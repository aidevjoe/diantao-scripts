/** 从标题/文案里直接读「X秒后完成」的秒数。 */
export function readSecondsInText(text: string): number | null {
  const m = /(\d{1,4})\s*秒/.exec(text);
  return m ? Number(m[1]) : null;
}
