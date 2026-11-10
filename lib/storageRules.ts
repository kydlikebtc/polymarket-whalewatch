// 存储台账里页面和引擎共用的线(2026-11-10)。单独成文件:/manage 的卡片是客户端组件,
// lib/storageLedger.ts 引了 fs / path,进不了浏览器那一包;这里零依赖,两边都能引。

/**
 * 库所在那块盘的余量低于这个比例:/manage 上标琥珀,引擎推一条运维通知(一次测量最多一条)。
 * 两成而不是一成:库文件、WAL 和 7 份同盘备份一起长,剩一成时已经来不及腾地方。
 */
export const DISK_LOW_RATIO = 0.2;

export interface DiskReading {
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

/** 余量占整块盘的比例;读不到 null。 */
export function diskFreeRatio(run: DiskReading): number | null {
  if (
    run.diskFreeBytes == null ||
    run.diskTotalBytes == null ||
    run.diskTotalBytes <= 0
  ) {
    return null;
  }
  return run.diskFreeBytes / run.diskTotalBytes;
}

/** 余量低于 DISK_LOW_RATIO。读不到不算低:不拿一个猜的数去喊人。 */
export function diskLow(run: DiskReading): boolean {
  const ratio = diskFreeRatio(run);
  return ratio != null && ratio < DISK_LOW_RATIO;
}
