import vectors from '../../../tests/contracts/frame-vectors.json';
import { crossCheckWithTs, runFrameVectors, timeHotPaths, type FrameVectorsFile } from '../src/conformance.ts';
import { loadArMapCore, type ArMapCore } from '../src/index.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (x: number) => (Number.isFinite(x) ? x.toExponential(1) : String(x));

function row(table: HTMLTableElement, cells: string[], cls?: string) {
  const tr = table.insertRow();
  for (const c of cells) {
    const td = tr.insertCell();
    td.textContent = c;
    if (cls) td.className = cls;
  }
}

async function run(core: ArMapCore, loadMs: number) {
  const vt = $<HTMLTableElement>('vectors');
  const tt = $<HTMLTableElement>('timing');
  while (vt.rows.length > 1) vt.deleteRow(1);
  while (tt.rows.length > 1) tt.deleteRow(1);

  const results = runFrameVectors(core, vectors as FrameVectorsFile);
  for (const r of results) row(vt, [r.id, fmt(r.error), fmt(r.tolerance), r.ok ? '✓' : `✗ ${r.note ?? ''}`], r.ok ? 'ok' : 'fail');

  const cross = crossCheckWithTs(core, 2000, 7);
  $('cross').innerHTML = '';
  const p = document.createElement('p');
  p.className = cross.ok ? 'ok' : 'fail';
  p.textContent = `${cross.ok ? '✓ совпадает' : '✗ расходится'}: ${cross.samples} случайных поз, макс. ошибка смещения ${fmt(cross.maxTranslationErrM)} м, поворота ${fmt(cross.maxRotationErrRad)} рад, ECEF ${fmt(cross.maxEcefErrM)} м, ENU ${fmt(cross.maxEnuErrM)} м`;
  $('cross').append(p);

  const timing = timeHotPaths(core, 20000);
  for (const t of timing) row(tt, [t.op, t.wasmNsPerCall.toFixed(0), t.tsNsPerCall.toFixed(0)]);

  const allOk = results.every((r) => r.ok) && cross.ok;
  const s = $('summary');
  s.className = allOk ? 'ok' : 'fail';
  s.textContent = `${allOk ? '✓ Ядро работает' : '✗ Есть ошибки'} · ABI v${core.abiVersion} · загрузка ${loadMs.toFixed(0)} мс · память WASM ${(core.memoryBytes() / 1024).toFixed(0)} КБ`;

  const report = {
    kind: 'ar-map/core-wasm-check',
    schema: 1,
    at: new Date().toISOString(),
    build: document.querySelector('meta[name="ar-build"]')?.getAttribute('content') ?? null,
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    abi: core.abiVersion,
    loadMs,
    memoryBytes: core.memoryBytes(),
    ok: allOk,
    vectors: results,
    crossCheck: cross,
    timing,
  };
  $('report').textContent = JSON.stringify(report, null, 1);
  return report;
}

async function main() {
  if (typeof WebAssembly !== 'object') {
    $('summary').textContent = '✗ Этот браузер не поддерживает WebAssembly';
    $('summary').className = 'fail';
    return;
  }
  const t0 = performance.now();
  let core: ArMapCore;
  try {
    core = await loadArMapCore();
  } catch (e) {
    $('summary').textContent = `✗ Не удалось загрузить ядро: ${String(e)}`;
    $('summary').className = 'fail';
    return;
  }
  const loadMs = performance.now() - t0;
  let report = await run(core, loadMs);
  const copy = $<HTMLButtonElement>('copy');
  const rerun = $<HTMLButtonElement>('rerun');
  copy.disabled = rerun.disabled = false;
  copy.onclick = async () => {
    await navigator.clipboard.writeText(JSON.stringify(report, null, 1));
    copy.textContent = 'Скопировано';
  };
  rerun.onclick = async () => {
    report = await run(core, loadMs);
  };
}

void main();
