/** The JSON the host embeds as `<script type="application/json" id="…">`; null when the page has none. */
export function readDataBlock(id: string): unknown {
  return JSON.parse(document.getElementById(id)?.textContent ?? 'null');
}
