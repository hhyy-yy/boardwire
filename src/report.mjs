import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { renderPage } from './report/view.mjs';
import { enableReport } from './report/client.mjs';

const css = readFileSync(new URL('./report/style.css', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const script = `(${enableReport.toString()})();`.replace(/\r\n?/g, '\n');
const digest = (s) => createHash('sha256').update(s).digest('base64');
const policy = `default-src 'none'; style-src 'sha256-${digest(css)}'; script-src 'sha256-${digest(script)}'; base-uri 'none'; form-action 'none'`;

export const assets = Object.freeze({ css, script, policy });

export function renderReport(report) {
  return renderPage(report, assets);
}
