// Getting a TCX file off the phone. Browsers handle downloads differently (especially inside iOS
// app browsers), so offer every route: file download, the iOS share sheet, and copying the text.
import { ctx } from '../ctx.js';
import { buildTcx, tcxFilename } from '../core/tcx.js';
import { buildCsv } from '../core/csvlog.js';
import { download, toast, esc } from './dom.js';

export function openExport(ride) {
  const name = tcxFilename(ride);
  const xml = buildTcx(ride);
  const file = typeof File === 'function' ? new File([xml], name, { type: 'application/xml' }) : null;
  const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));

  ctx.openSheet(
    `<h2>TCX file</h2>
     <p style="word-break:break-all">${esc(name)}</p>
     <button class="btn primary" id="dl">Download file</button>
     ${canShare ? '<button class="btn" id="sh">Share or save to Files</button>' : ''}
     <button class="btn" id="cp">Copy file contents</button>
     <button class="btn" id="csv">Download ride log (CSV)</button>
     <button class="btn" id="x">Close</button>`,
    (sheet) => {
      sheet.querySelector('#dl').onclick = () => {
        download(name, xml);
        toast('If nothing downloaded, try Share or Copy');
      };
      const sh = sheet.querySelector('#sh');
      if (sh)
        sh.onclick = async () => {
          try {
            await navigator.share({ files: [file], title: name });
          } catch (e) {
            if (e?.name !== 'AbortError') toast('Sharing failed: ' + (e?.message || e));
          }
        };
      sheet.querySelector('#cp').onclick = async () => {
        try {
          await navigator.clipboard.writeText(xml);
          toast('Copied. Paste into a text file and save it as .tcx');
        } catch {
          toast('Copy was blocked by the browser');
        }
      };
      sheet.querySelector('#csv').onclick = () => download(name.replace(/\.tcx$/, '.csv'), buildCsv(ride), 'text/csv');
      sheet.querySelector('#x').onclick = () => ctx.closeSheet();
    },
  );
}
