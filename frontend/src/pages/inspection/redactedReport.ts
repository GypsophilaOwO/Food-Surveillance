import type { AiReviewQueueItemVO, InspectionDetailJoinItem, InspectionEvidenceVO } from '@/types'
import { INSPECTION_STATUS_META, RISK_LEVEL_ZH, VERDICT_LABELS } from './inspectionLabels'

// 展示文件仅接受枚举的固定译名和按当前顺序生成的序号。禁止复制原对象或回退展示原始字符串。
function label<T>(map: Record<string, T>, key: unknown): T | undefined {
  if (typeof key !== 'string' || !Object.hasOwn(map, key)) return undefined
  return map[key]
}
const grade = (value: unknown) => label(RISK_LEVEL_ZH, value) ?? '未记录'
const status = (value: unknown) => label(INSPECTION_STATUS_META, value)?.label ?? '未记录'
const verdict = (value: unknown) => label(VERDICT_LABELS, value) ?? '未记录'
const sequence = (index: number) => String(index + 1).padStart(2, '0')
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

type Report = {
  heading: string
  note: string
  highlights: [string, string][]
  columns: string[]
  rows: string[][]
}

export function queueReport(records: AiReviewQueueItemVO[]): Report {
  const reviewed = records.filter(item => label(VERDICT_LABELS, item.humanVerdict)).length
  return {
    heading: '巡检复核报告',
    note: '当前页的复核进度，序号按展示顺序生成。同一工单仅展示最近一次人工结论。',
    highlights: [['本页工单', String(records.length)], ['已复核', String(reviewed)],
      ['待人工核验', String(records.filter(row => row.inspectionStatus === 'REVIEW_REQUIRED').length)]],
    columns: ['序号', '建档原判', '最近结论', '人工等级', '工单状态'],
    rows: records.map((row, i) => [sequence(i), grade(row.mlPredictedLevel),
      row.humanVerdict ? verdict(row.humanVerdict) : '待复核', grade(row.correctedLevel), status(row.inspectionStatus)]),
  }
}

export function ledgerReport(records: InspectionDetailJoinItem[]): Report {
  return {
    heading: '巡检台账报告',
    note: '仅展示当前页的工单等级与进度，序号不对应系统编号。未核实来源的历史记录仅供参考。',
    highlights: [['本页工单', String(records.length)],
      ['待人工核验', String(records.filter(row => row.inspectionStatus === 'REVIEW_REQUIRED').length)],
      ['预置演示', String(records.filter(row => row.inspectionSource === 'DEMO').length)]],
    columns: ['序号', '来源', '当前等级', '工单状态'],
    rows: records.map((row, i) => [sequence(i), label({
      DEMO: '演示', DISH: '单菜巡检', ON_SITE: '现场研判', BATCH: '情景扫描',
    }, row.inspectionSource) ?? '待核实', grade(row.mlPredictedLevel), status(row.inspectionStatus)]),
  }
}

export function timelineReport(data: InspectionEvidenceVO): Report {
  const legacy = data.reviews.length === 0 && data.legacyFeedback
  const latest = data.reviews.at(-1) ?? data.legacyFeedback
  return {
    heading: '人工复核时间线',
    note: legacy ? '历史工单仅留存最后一次人工结论，无法还原逐次操作。'
      : '按复核先后顺序排列。仅记录意见的操作保留当时的工单状态。',
    highlights: [['建档原判', grade(data.original.level)],
      ['最近人工等级', latest ? grade(latest.correctedLevel) : '未复核'], ['工单当前等级', grade(data.effectiveLevel)]],
    columns: ['顺序', '人工结论', '确认等级', '同步情况', '工单变化'],
    rows: legacy ? [['留存', verdict(legacy.verdict), grade(legacy.correctedLevel), '未记录', '未记录']]
      : data.reviews.map((r, i) => [sequence(i), verdict(r.verdict), grade(r.correctedLevel),
        r.synced === true ? '已同步' : r.synced === false ? '仅记录意见' : '未记录',
        status(r.previousStatus) + ' → ' + status(r.resultingStatus)]),
  }
}

// 独立静态文档，不加载应用外壳、脚本、远程字体或图片。浏览器打印时只保留报告正文。
export function reportDocument(report: Report) {
  const { heading, note, highlights, columns, rows } = report
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(heading)} · FoodSurveillance</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#edf3ef;color:#16362a;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:960px;margin:5vh auto;background:white;border-top:5px solid #087855;padding:clamp(16px,5vw,56px);box-shadow:0 15px 55px #183d2810}
header,footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
header{color:#087052;font-weight:750}header span{font-size:12px;background:#e3f6ed;border-radius:50px;padding:4px 12px}
h1{margin:32px 0 5px;font-size:clamp(24px,4vw,34px);line-height:1.3}p,footer,th,dt{color:#526b60;font-size:13px}p{margin:0}
dl{border-block:1px solid #dae6df;margin:26px 0;display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:18px 0}
dd{margin:3px 0 0;font-size:clamp(15px,2.5vw,23px);font-weight:700;color:#076948}
table{border-spacing:0;width:100%;text-align:left}th,td{padding:12px 10px;border-bottom:1px solid #e6eee9}
th{background:#f2f7f4}td:first-child{color:#087052;font-variant-numeric:tabular-nums;font-weight:650}
tr{break-inside:avoid}footer{margin-top:36px;padding-top:16px;border-top:1px solid #d7e6de;font-size:12px}
@media screen and (max-width:650px){
main{margin:0;min-height:100vh}thead{display:none}table,tbody{display:block}tr{display:grid;grid-template-columns:1fr 1fr;gap:9px;padding:14px 0;border-bottom:1px solid #d7e6de}
td{padding:0;border:0;font-size:14px}td:first-child{grid-column:1/-1}td:before{content:attr(data-label);display:block;font-size:12px;color:#526b60}
td:first-child:before{display:inline;margin-right:6px}}
@page{size:A4;margin:14mm}@media print{main{margin:0;padding:0;border:0;box-shadow:none}body{background:white}.hint{display:none}th,td{padding:9px 5px}}
</style></head><body><main>
<header>FoodSurveillance <span>脱敏展示 · 仅供演练</span></header>
<h1>${escape(heading)}</h1><p>${escape(note)}</p>
<dl>${highlights.map(([name, value]) => '<div><dt>' + escape(name) + '</dt><dd>' + escape(value) + '</dd></div>').join('')}</dl>
${rows.length ? '<table><thead><tr>' + columns.map(c => '<th scope="col">' + escape(c) + '</th>').join('') +
  '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map((value, i) =>
    '<td data-label="' + escape(columns[i]) + '">' + escape(value) + '</td>').join('') + '</tr>').join('') +
  '</tbody></table>' : '<p>暂无人工复核记录</p>'}
<footer>脱敏快照 · 仅展示生成时的状态 <span class="hint">按 Ctrl + P 打印或保存为 PDF</span></footer>
</main></body></html>`
}
