// 浏览器那一份代码的翻译装载器(下一轮优化 R12,2026-12-24)。next.config.mjs 把它挂在浏览器构建的
// 每个 .ts / .tsx 上(webpack 和 Turbopack 用同一个),服务端构建、worker 和测试不经过它。
//
// 在这之前 app/i18n.tsx 把整本字典(gzip 后约 600 kB,中文键加英文)打进每一页都要下载的那一块。
// 现在每个文件只带它自己的:源码里的中文字面量凡是字典里有的,连同英文登记到 lib/i18n/registry.ts。
// 登记写在模块末尾,模块执行完就有了,早于任何一次渲染,所以不用等、也不会先闪一下中文。代码怎么
// 切块,译文就跟着怎么切块:一页只下载它自己用到的那些文件的译文。
//
// 只认字面量。接口返回的中文(钱包标签、策略名)不在任何浏览器模块里:显示它们的那个文件写一行
//     // @i18n-from ../lib/walletTags.ts
// 装载器就把那个文件里的字面量也登记上,原文只有一份。拼出来的(「🏅 分类榜·」加品类)写开头,字典里
// 这样开头的都登记:
//     // @i18n-prefix 🏅 分类榜·
// 漏了也不会一直是中文:app/i18n.tsx 会补拉
// 整本字典再重渲,只是慢一下;开发时控制台会写出是哪一句。
//
// lib/i18n/fullDict.ts 在浏览器里换成 null:服务端渲染用整本字典,浏览器用登记的那些。
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");
const DICT_DIR = path.join(ROOT, "lib/i18n/dict");
const I18N_DIR = path.join(ROOT, "lib/i18n") + path.sep;
const FULL_DICT = path.join(ROOT, "lib/i18n/fullDict.ts");
const REGISTRY = path.join(ROOT, "lib/i18n/registry");
const SOURCE_DIRS = ["app", "lib"].map((d) => path.join(ROOT, d) + path.sep);

let cached = null;

const dictFiles = () =>
  fs
    .readdirSync(DICT_DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => path.join(DICT_DIR, f));

/** 整本字典。分片都是纯对象字面量,转成 CommonJS 直接执行;有一个分片改了就重读。 */
function loadDict() {
  const files = dictFiles();
  const stamp = files.map((f) => `${f}:${fs.statSync(f).mtimeMs}`).join("|");
  if (cached && cached.stamp === stamp) return cached.dict;
  const done = new Map();
  const load = (file) => {
    if (done.has(file)) return done.get(file);
    const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    const mod = { exports: {} };
    done.set(file, mod.exports);
    new Function("exports", "module", "require", js)(mod.exports, mod, (id) =>
      load(path.join(path.dirname(file), `${id}.ts`)),
    );
    return mod.exports;
  };
  const dict = load(path.join(DICT_DIR, "index.ts")).DICT;
  cached = { stamp, dict };
  return dict;
}

/** 字面量,或者几段字面量用 + 接起来的一句;别的是 null。 */
function literalText(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  // 对象的键也可能是要翻译的话:{ 大额: … } 这种不带引号的。
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return literalText(node.expression);
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    if (ts.isIdentifier(node.left) || ts.isIdentifier(node.right)) return null;
    const a = literalText(node.left);
    const b = a == null ? null : literalText(node.right);
    return b == null ? null : a + b;
  }
  return null;
}

/** 这份源码里出现过的、字典里有的字面量和它们的英文。 */
function entriesOf(source, fileName, dict) {
  const out = {};
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) return;
    const text = literalText(node);
    if (text != null && Object.hasOwn(dict, text)) out[text] = dict[text];
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** 「// @i18n-from 相对路径」指到的那些文件。 */
function includedFiles(source, file) {
  return [...source.matchAll(/^\/\/ @i18n-from (\S+)$/gm)].map((m) =>
    path.resolve(path.dirname(file), m[1]),
  );
}

/** 「// @i18n-prefix 开头」:字典里这样开头的句子。 */
function prefixedEntries(source, dict) {
  const heads = [...source.matchAll(/^\/\/ @i18n-prefix (.+)$/gm)].map((m) =>
    m[1].trim(),
  );
  if (heads.length === 0) return {};
  return Object.fromEntries(
    Object.entries(dict).filter(([zh]) => heads.some((h) => zh.startsWith(h))),
  );
}

/** 从这个文件到登记处的相对路径(Turbopack 不认绝对路径的 import)。 */
function registryFrom(file) {
  const rel = path.relative(path.dirname(file), REGISTRY);
  const posix = rel.split(path.sep).join("/");
  return posix.startsWith(".") ? posix : `./${posix}`;
}

function transform(source, file, dict) {
  if (file === FULL_DICT) return "export const FULL_DICT = null;\n";
  if (!SOURCE_DIRS.some((d) => file.startsWith(d))) return source;
  // 字典自己不登记自己;它只作为补拉的那一块存在。
  if (file.startsWith(I18N_DIR)) return source;
  if (!/[\u3400-\u9fff]|@i18n-/.test(source)) return source;
  const entries = entriesOf(source, file, dict);
  for (const from of includedFiles(source, file))
    Object.assign(
      entries,
      entriesOf(fs.readFileSync(from, "utf8"), from, dict),
    );
  Object.assign(entries, prefixedEntries(source, dict));
  if (Object.keys(entries).length === 0) return source;
  return `${source}\nimport { registerText as __wwRegisterText } from ${JSON.stringify(registryFrom(file))};\n__wwRegisterText(${JSON.stringify(entries)});\n`;
}

module.exports = function clientDictLoader(source, map) {
  const file = this.resourcePath;
  const callback = this.async();
  try {
    const dict = loadDict();
    const out = transform(source, file, dict);
    if (out !== source)
      for (const f of [...dictFiles(), ...includedFiles(source, file)])
        this.addDependency(f);
    callback(null, out, out === source ? map : undefined);
  } catch (e) {
    callback(e);
  }
};
module.exports.entriesOf = entriesOf;
module.exports.includedFiles = includedFiles;
module.exports.loadDict = loadDict;
module.exports.transform = transform;
module.exports.ROOT = ROOT;
