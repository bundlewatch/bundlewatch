import { html, SafeHtml } from '../html.ts';
import { PAGE_STYLES } from '../static/page-styles.ts';
import type { ResultsData } from '../validators.ts';
import { mark } from './layout.ts';
import {
  type FileView,
  budgetRatio,
  NEAR,
  quietLimit,
  reportBody,
  toReportView,
} from './results-page.ts';

// Keep the embedded document manageable. This is our own display budget.
const MAX_ROWS = 200;

const priority = (file: FileView): number => {
  if (file.kind === 'error' || file.kind === 'over') return 2;
  return budgetRatio(file) >= NEAR ? 1 : 0;
};

const styles = new SafeHtml(`${PAGE_STYLES}
main { max-width: 980px; margin: auto; padding: clamp(16px, 4vw, 36px); overflow-wrap: anywhere }
.crumbs { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center }
.crumbs b { display: inline-flex; align-items: center; gap: 8px }
h1 { font-size: clamp(26px, 4vw, 38px) }
section { margin-top: 32px }
details { overflow-x: auto }
table { min-width: 540px }
`);

/** Self-contained HTML for GitHub. Only trusted, static CSS bypasses escaping. */
export const renderResultsArtifact = (
  payload: ResultsData,
  { compare = true, buildSha }: { compare?: boolean; buildSha?: string } = {},
): string => {
  const view = toReportView(payload);
  const rows = view.files
    .toSorted(
      (a, b) =>
        priority(b) - priority(a) ||
        (view.hasBaseline
          ? Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0)
          : budgetRatio(b) - budgetRatio(a)),
    )
    .slice(0, MAX_ROWS);
  const omitted = view.files.length - rows.length;
  // Without a baseline the size chart already leads with these files.
  const close = rows.filter((file) => budgetRatio(file) >= NEAR);
  const alerts =
    view.hasBaseline && close.length > 0
      ? html`<ul class="quiet">${close.map(
          (file) => html`<li><b>${file.path}</b> · ${quietLimit(file)}</li>`,
        )}
      </ul>`
      : undefined;
  const notice = view.hasBaseline
    ? undefined
    : html`<p class="lede">${
        compare
          ? 'No baseline available. Showing sizes against limits.'
          : 'Comparison disabled. Showing sizes against limits.'
      }</p>`;
  return html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BundleWatch bundle sizes</title>
  <style>${styles}</style>
</head>
<body>
<main>
  <p class="crumbs">
    <b>${mark(25)} BundleWatch</b>
    ${view.prefix && html`<span>${view.prefix}</span>`}
    ${view.shortSha && html`<span>PR head <code>${view.shortSha}</code></span>`}
    ${buildSha && buildSha !== payload.details.commitSha && html`<span>Built <code>${buildSha.slice(0, 7)}</code></span>`}
  </p>
  ${omitted > 0 && html`<p>Totals cover all ${view.files.length} files. ${omitted} omitted below. Failures take priority.</p>`}
  ${reportBody(view, { rows, notice, alerts })}
</main>
</body>
</html>`.value;
};
