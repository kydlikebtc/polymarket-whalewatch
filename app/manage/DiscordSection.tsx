"use client";
import { useCallback, useEffect, useState } from "react";
import { authHeaders, timeText } from "./shared";
import "../me/services.css";

type Audience = "public" | "member" | "dev";
type Target = { id:number; label:string; guildId:string; channelId:string; audience:Audience; paused:boolean; lastOkAt:number|null; lastError:string|null };
type Route = { id:number; targetId:number; kind:string; enabled:boolean; delaySec:number; minUsd:number|null; minWallets:number|null; categories:string[]; strategyIds:number[] };
type Draft = Omit<Route,"id"> & {id?:number};
type Catalog = { guildName:string; channels:{id:string;name:string;categoryName:string|null;canSend:boolean;audiences:Audience[]}[] };
type Overview = {
  status:{pushConfigured:boolean;pushMissing:string[];publicDelaySec:number;applicationId:string|null;guildId:string|null;installUrl:string|null;lastCycleAt:number|null};
  settings:{enabled:boolean;memberRoleId:string;devRoleId:string};
  targets:Target[];routes:Route[];kinds:string[];
  strategies:{id:number;name:string;pushEnabled:number}[];
  deliverySummary:{status:string;count:number}[];
  engineHealth:{ok:boolean;staleLoops:string[]};
  deliveries:{id:number;kind:string;title:string|null;targetId:number;messageId:string|null;status:string;attempts:number;lastError:string|null;createdAt:number;deliveredAt:number|null;dueAt:number}[];
  services:{command:string;label:string;path:string;detail:string}[];
  roleSync:{discordUserId:string;desiredTier:string;status:string;lastError:string|null}[];
};
const LABELS:Record<string,string>={large:"大额成交",consensus:"聪明钱共识",cohort:"同批新钱包",discovery:"聪明钱发现",strategy_entry:"策略进场",strategy_settle:"策略结算",pulse:"市场日榜",scorecard:"每日战报",weekly:"周报",moves:"聪明钱动向",overview:"全站总览",perps_whale:"永续大户动作",perps_liquidation:"永续爆仓"};
const AUDIENCES:Record<Audience,string>={public:"公开 / 延迟",member:"会员",dev:"开发者"};
const STATUSES:Record<string,string>={pending:"等待投递",sending:"发送中",sent:"已发送",failed:"发送失败",uncertain:"结果待核对",cancelled:"已取消"};
const emptyRoute=():Draft=>({targetId:0,kind:"large",delaySec:0,minUsd:null,minWallets:null,categories:[],strategyIds:[],enabled:true});
const card={padding:"var(--s-4)"};

export default function DiscordSection({token}:{token:string}) {
  const [data,setData]=useState<Overview|null>(null);
  const [catalog,setCatalog]=useState<Catalog|null>(null);
  const [error,setError]=useState("");
  const [channelError,setChannelError]=useState("");
  const [busy,setBusy]=useState(false);
  const [loadingChannels,setLoadingChannels]=useState(false);
  const [notice,setNotice]=useState("");
  const [result,setResult]=useState<unknown>(null);
  const [target,setTarget]=useState<{label:string;channelId:string;audience:Audience}>({label:"",channelId:"",audience:"member"});
  const [route,setRoute]=useState<Draft>(emptyRoute);
  const [roles,setRoles]=useState({memberRoleId:"",devRoleId:""});

  const load=useCallback(async()=>{
    const response=await fetch("/api/admin/discord",{headers:authHeaders(token),cache:"no-store"});
    const body=await response.json();
    if(!response.ok)throw new Error(body.error||"加载失败");
    setData(body);setRoles({memberRoleId:body.settings.memberRoleId,devRoleId:body.settings.devRoleId});
  },[token]);
  const loadChannels=useCallback(async()=>{
    setLoadingChannels(true);setChannelError("");
    try {
      const response=await fetch("/api/admin/discord",{method:"POST",headers:{...authHeaders(token),"content-type":"application/json"},body:JSON.stringify({action:"channels"})});
      const body=await response.json();
      if(!response.ok)throw new Error(body.error||"无法读取频道");
      setCatalog(body);
    }catch(e){setChannelError(e instanceof Error?e.message:"无法读取频道");}
    finally{setLoadingChannels(false);}
  },[token]);
  useEffect(()=>{void load().catch(e=>setError(e.message));},[load]);
  useEffect(()=>{if(data?.status.pushConfigured)void loadChannels();},[data?.status.pushConfigured,data?.status.guildId,loadChannels]);
  async function act(body:unknown,success="设置已保存") {
    setBusy(true);setError("");setNotice("");
    try {
      const response=await fetch("/api/admin/discord",{method:"POST",headers:{...authHeaders(token),"content-type":"application/json"},body:JSON.stringify(body)});
      const value=await response.json();
      if(!response.ok)throw new Error(typeof value.error==="string"?value.error:"操作失败");
      setResult(value);setNotice(success);await load();return true;
    }catch(e){setError(e instanceof Error?e.message:"操作失败");return false;}
    finally{setBusy(false);}
  }
  function selectChannel(id:string) {
    const channel=catalog?.channels.find(c=>c.id===id);
    if(channel)setTarget({channelId:id,label:channel.name,audience:channel.audiences.includes("member")?"member":channel.audiences.includes("dev")?"dev":"public"});
    else setTarget({channelId:"",label:"",audience:"member"});
  }
  function selectRouteTarget(id:number) {
    const dest=data?.targets.find(t=>t.id===id);
    setRoute(r=>({...r,targetId:id,delaySec:dest?.audience==="public"?Math.max(r.delaySec,data?.status.publicDelaySec??1800):r.delaySec}));
  }
  function editRoute(r:Route) {
    setRoute({id:r.id,targetId:r.targetId,kind:r.kind,enabled:r.enabled,delaySec:r.delaySec,minUsd:r.minUsd,minWallets:r.minWallets,categories:r.categories,strategyIds:r.strategyIds});
    document.getElementById("discord-route-editor")?.scrollIntoView({behavior:"smooth",block:"start"});
  }
  const selectedChannel=catalog?.channels.find(c=>c.id===target.channelId);
  const count=(status:string)=>data?.deliverySummary.find(s=>s.status===status)?.count??0;
  const activeRoutes=data?.routes.filter(r=>r.enabled&&!data.targets.find(t=>t.id===r.targetId)?.paused).length??0;

  return <section style={{display:"grid",gap:"var(--s-4)"}} aria-label="Discord 信号推送">
    <div className="service-row"><div><h2>Discord 信号推送</h2><p className="ds-hint">网站产生信号后，Bot 按下方规则推送到对应频道。</p></div><button className="ds-btn" disabled={busy} onClick={()=>void load().catch(e=>setError(e.message))}>刷新状态</button></div>
    {error&&<div className="ds-callout ds-callout--warn" role="alert">{error}</div>}
    {notice&&<div className="ds-callout" role="status">{notice}</div>}
    {!data&&<p className="ds-hint">正在读取推送配置…</p>}
    {data&&<>
      <div className="service-grid">
        <div className="ds-card" style={card}><span className="ds-hint">自动推送</span><h3>{data.settings.enabled?"已启用":"已暂停"}</h3><p className="ds-hint">最近运行 {timeText(data.status.lastCycleAt)}</p><button className="ds-btn ds-btn--primary" disabled={busy||(!data.settings.enabled&&!data.status.pushConfigured)} onClick={()=>void act({action:"settings",enabled:!data.settings.enabled},data.settings.enabled?"自动推送已暂停":"自动推送已启用；新信号将按规则投递")}>{data.settings.enabled?"暂停自动推送":"启用自动推送"}</button></div>
        <div className="ds-card" style={card}><span className="ds-hint">频道与规则</span><h3>{data.targets.length} 个频道 · {activeRoutes} 条启用规则</h3><p className="ds-hint">{catalog?.guildName||"已配置服务器"} · {data.status.guildId||"未设置"}</p><button className="ds-btn" disabled={busy||!data.status.pushConfigured} onClick={()=>void act({action:"check"},"频道权限检查完成，请查看检查详情")}>检查频道权限</button></div>
        <div className="ds-card" style={card}><span className="ds-hint">投递情况</span><h3>{count("sent")} 已发送 · {count("pending")} 待发送</h3><p className="ds-hint">失败 {count("failed")} · 待核对 {count("uncertain")}</p><a href="#discord-deliveries">查看投递记录 ↓</a></div>
      </div>
      {!data.status.pushConfigured&&<div className="ds-callout ds-callout--warn">推送待配置：{data.status.pushMissing.join("、")}。Bot 令牌由服务器环境变量保存。</div>}
      <p className="ds-hint">频道推送可独立使用，无需先配置 Discord 登录或指令回调。配置只接收创建后的新信号；策略类推送还须在策略管理中开启。</p>
      {!data.engineHealth.ok&&<div className="ds-callout ds-callout--warn">采集引擎暂无健康心跳，实时信号会等待恢复；报告与结算不受此暂停影响，频道测试仍可使用。</div>}

      {/* 添加频道的表单和已有频道并排（2026-12-06），原来上下排。 */}
      <div className="manage-two-col manage-two-col--top">
      <form className="ds-card service-form" onSubmit={e=>{e.preventDefault();void act({action:"upsert-target",...target,guildId:data.status.guildId},"推送频道已添加").then(ok=>{if(ok)setTarget({label:"",channelId:"",audience:"member"});});}}>
        <div className="service-row"><div><h3>添加推送频道</h3><p className="ds-hint">选择服务器中的文字频道，保存时核验 Bot 发送权限和会员可见范围。</p></div><button type="button" className="ds-btn" disabled={busy||loadingChannels||!data.status.pushConfigured} onClick={()=>void loadChannels()}>{loadingChannels?"读取中…":"重新读取频道"}</button></div>
        {channelError&&<p className="ds-callout ds-callout--warn" role="alert">{channelError}</p>}
        <div className="service-grid">
          <label>Discord 频道<select className="ds-input" required value={target.channelId} onChange={e=>selectChannel(e.target.value)}><option value="">选择服务器中的频道</option>{catalog?.channels.map(c=><option key={c.id} value={c.id} disabled={!c.canSend}>{c.categoryName?`${c.categoryName} / `:""}#{c.name}{!c.canSend?"（Bot 无法发送）":""}</option>)}</select></label>
          <label>显示名称<input className="ds-input" required maxLength={80} value={target.label} onChange={e=>setTarget({...target,label:e.target.value})}/></label>
          <label>接收内容范围<select className="ds-input" value={target.audience} onChange={e=>setTarget({...target,audience:e.target.value as Audience})}>{(selectedChannel?.audiences??["public","member","dev"] as Audience[]).map(a=><option key={a} value={a}>{AUDIENCES[a]}</option>)}</select></label>
        </div><button className="ds-btn" disabled={busy||!selectedChannel?.canSend}>保存频道</button>
      </form>
      <div className="ds-card" style={card}><h3>推送频道</h3>{!data.targets.length&&<p className="ds-empty">添加已有频道，或在下方初始化服务器结构。</p>}{data.targets.map(t=><article className="service-row" key={t.id}>
        <div><strong><a href={`https://discord.com/channels/${t.guildId}/${t.channelId}`} target="_blank" rel="noreferrer">#{t.label}</a></strong> · {AUDIENCES[t.audience]} · {t.paused?"已暂停":"已启用"}<p className="ds-hint">最近成功 {timeText(t.lastOkAt)}{t.lastError?` · ${t.lastError}`:""}</p></div>
        <div className="service-links"><button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>void act({action:"upsert-target",id:t.id,label:t.label,guildId:t.guildId,channelId:t.channelId,audience:t.audience,paused:!t.paused})}>{t.paused?"恢复频道":"暂停频道"}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>void act({action:"test",targetId:t.id},`测试消息已发送至 #${t.label}`)}>发送测试消息</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>void act({action:"delete-target",id:t.id},"投递配置已移除，Discord 频道仍保留")}>移除配置</button></div>
      </article>)}</div>

      </div>
      <form id="discord-route-editor" className="ds-card service-form" onSubmit={e=>{e.preventDefault();void act({action:"upsert-route",...route,categories:route.categories.map(c=>c.trim()).filter(Boolean)},"推送规则已保存").then(ok=>{if(ok)setRoute(emptyRoute());});}}>
        <h3>{route.id?"编辑推送规则":"添加推送规则"}</h3><div className="service-grid">
          <label>信号类型<select className="ds-input" value={route.kind} disabled={!!route.id} onChange={e=>setRoute({...route,kind:e.target.value,strategyIds:[]})}>{data.kinds.map(k=><option key={k} value={k}>{LABELS[k]||k}</option>)}</select></label>
          <label>推送到<select className="ds-input" required value={route.targetId||""} disabled={!!route.id} onChange={e=>selectRouteTarget(Number(e.target.value))}><option value="">选择推送频道</option>{data.targets.map(t=><option key={t.id} value={t.id}>#{t.label}{t.paused?"（频道已暂停）":""}</option>)}</select></label>
          <label>延迟（秒）<input className="ds-input" type="number" min="0" max="86400" required value={route.delaySec} onChange={e=>setRoute({...route,delaySec:Number(e.target.value)})}/></label>
          <label>最低金额（美元，可选）<input className="ds-input" type="number" min="0" step="any" value={route.minUsd??""} onChange={e=>setRoute({...route,minUsd:e.target.value?Number(e.target.value):null})}/></label>
          <label>最少钱包数（可选）<input className="ds-input" type="number" min="1" value={route.minWallets??""} onChange={e=>setRoute({...route,minWallets:e.target.value?Number(e.target.value):null})}/></label>
          <label>市场分类（可选，逗号分隔）<input className="ds-input" placeholder="留空表示全部分类" value={route.categories.join(",")} onChange={e=>setRoute({...route,categories:e.target.value.split(",")})}/></label>
        </div>
        {route.kind.startsWith("strategy_")&&<fieldset><legend>指定策略（不选表示所有已开启推送的策略）</legend><div className="service-checks">{data.strategies.map(s=><label key={s.id}><input type="checkbox" checked={route.strategyIds.includes(s.id)} onChange={e=>setRoute({...route,strategyIds:e.target.checked?[...route.strategyIds,s.id]:route.strategyIds.filter(id=>id!==s.id)})}/>{s.name}{s.pushEnabled?"":"（策略推送已关闭）"}</label>)}</div></fieldset>}
        <p className="ds-hint">公开实时信号至少延迟 {data.status.publicDelaySec} 秒。所有筛选条件同时满足才会推送；日榜、战报、周报通常无需金额和钱包筛选。</p>
        <div className="service-checks"><label><input type="checkbox" checked={route.enabled} onChange={e=>setRoute({...route,enabled:e.target.checked})}/>启用这条规则</label></div>
        <div className="service-links"><button className="ds-btn ds-btn--primary" disabled={busy||!route.targetId}>保存推送规则</button>{route.id&&<button type="button" className="ds-btn" onClick={()=>setRoute(emptyRoute())}>取消编辑</button>}</div>
      </form>
      <div className="ds-card" style={card}><h3>信号 → 频道</h3>{!data.routes.length&&<p className="ds-empty">设置第一条规则后，新信号将进入对应频道。</p>}{data.routes.map(r=>{
        const destination=data.targets.find(t=>t.id===r.targetId);
        const filters=[r.minUsd==null?null:`金额 ≥ $${r.minUsd.toLocaleString()}`,r.minWallets==null?null:`钱包 ≥ ${r.minWallets}`,...r.categories,...r.strategyIds.map(id=>data.strategies.find(s=>s.id===id)?.name??`策略 ${id}`)].filter(Boolean);
        return <article className="service-row" key={r.id}><div><strong>{LABELS[r.kind]||r.kind} → #{destination?.label||"频道已移除"}</strong><p className="ds-hint">{!r.enabled?"规则已暂停":destination?.paused?"频道已暂停":"规则已启用"} · {r.delaySec?`延迟 ${r.delaySec} 秒`:"即时投递"}{filters.length?` · ${filters.join(" · ")}`:""}</p></div><div className="service-links"><button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>editRoute(r)}>编辑规则</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>void act({action:"upsert-route",id:r.id,targetId:r.targetId,kind:r.kind,enabled:!r.enabled})}>{r.enabled?"暂停规则":"恢复规则"}</button><button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>void act({action:"delete-route",id:r.id},"推送规则已删除")}>删除规则</button></div></article>;
      })}</div>
      <div id="discord-deliveries" className="ds-card" style={card}><h3>最近投递</h3><p className="ds-hint">发送结果不明确的消息需先在 Discord 核对，系统不会自动重复发送。</p>{!data.deliveries.length&&<p className="ds-empty">暂时没有信号投递记录。可先发送频道测试消息，再等待网站产生新信号。</p>}{data.deliveries.slice(0,30).map(d=>{
        const destination=data.targets.find(t=>t.id===d.targetId);
        return <article className="service-row" key={d.id}><div><strong>{LABELS[d.kind]||d.kind} → #{destination?.label||"已移除频道"}</strong> · {STATUSES[d.status]||d.status}<p>{d.title}</p><p className="ds-hint">{timeText(d.deliveredAt??d.createdAt)} · 尝试 {d.attempts} 次{d.status==="pending"?` · 计划 ${timeText(d.dueAt)}`:""}{d.lastError?` · ${d.lastError}`:""}</p></div><div className="service-links">{d.messageId&&destination&&<a className="ds-btn ds-btn--sm" target="_blank" rel="noreferrer" href={`https://discord.com/channels/${destination.guildId}/${destination.channelId}/${d.messageId}`}>查看消息</a>}{d.status==="failed"&&<button className="ds-btn ds-btn--sm" disabled={busy} onClick={()=>void act({action:"retry",jobId:d.id},"已重新加入投递队列")}>重试</button>}</div></article>;
      })}</div>

      <details className="ds-card" style={card}><summary>服务器初始化与检查详情</summary><p className="ds-hint">初始化将建立默认分类、频道、身份组和会员面板；现有同名资源会复用。</p><div className="service-links">{data.status.installUrl&&<a className="ds-btn" href={data.status.installUrl} target="_blank" rel="noreferrer">安装 Bot</a>}<button className="ds-btn" disabled={busy} onClick={()=>void act({action:"setup",apply:false},"初始化预览已生成")}>预览结构</button><button className="ds-btn" disabled={busy||!data.status.pushConfigured} onClick={()=>void act({action:"setup",apply:true},"服务器初始化完成").then(ok=>{if(ok)void loadChannels();})}>初始化角色与频道</button></div>{result!=null&&<pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:300,overflow:"auto"}}>{JSON.stringify(result,null,2)}</pre>}</details>
      <details className="ds-card" style={card}><summary>账户、会员角色与查询服务</summary><p className="ds-hint">这些服务需要进一步配置网站登录与交互回调，不影响频道信号推送。</p>
        <form className="service-form" onSubmit={e=>{e.preventDefault();void act({action:"settings",...roles});}}><h3>会员角色映射</h3><div className="service-grid"><label>会员角色 ID<input className="ds-input" value={roles.memberRoleId} onChange={e=>setRoles({...roles,memberRoleId:e.target.value})}/></label><label>开发者角色 ID<input className="ds-input" value={roles.devRoleId} onChange={e=>setRoles({...roles,devRoleId:e.target.value})}/></label></div><div className="service-links"><button className="ds-btn" disabled={busy}>保存映射</button><button type="button" className="ds-btn" disabled={busy||!data.status.pushConfigured} onClick={()=>void act({action:"sync"},"会员角色核对完成")}>核对会员角色</button></div></form>
        {data.services.map(s=><div className="service-row" key={s.path}><span><code>/{s.command}</code> · {s.label}<p className="ds-hint">{s.detail}</p></span><a href={s.path}>网站入口</a></div>)}
        {data.roleSync.map(r=><div className="service-row" key={r.discordUserId}><span>{r.discordUserId} → {r.desiredTier}<p className="ds-hint">{r.status} {r.lastError}</p></span></div>)}
      </details>
    </>}
  </section>;
}
