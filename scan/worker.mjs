/* Moteur du scan, dans un fil séparé pour ne pas figer l'écran.
   Il transforme une image en « empreinte » de 384 nombres et la compare à celles
   du catalogue. Tout se passe sur l'appareil, aucune image n'est envoyée.
   Modèle : DINOv2 small (Meta, licence Apache 2.0). Moteur : ONNX Runtime Web (Microsoft, licence MIT). */
import * as ort from './ort.wasm.min.mjs';

const SIZE = 224, DIM = 384;
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
let session, ids, refs, norms;

async function init({ model, wasm }) {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href;
  ort.env.wasm.wasmBinary = wasm;
  const get = async f => { const r = await fetch(new URL(f, import.meta.url)); if (!r.ok) throw new Error(f); return r; };
  ids = await (await get('refs.json')).json();
  refs = new Int8Array(await (await get('refs.bin')).arrayBuffer());
  if (refs.length !== ids.length * DIM) throw new Error('empreintes incomplètes');
  norms = ids.map((_, n) => { let s = 0; for (let j = 0; j < DIM; j++) s += refs[n * DIM + j] ** 2; return Math.sqrt(s) || 1; });
  session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

async function embed(d) {
  const n = SIZE * SIZE, a = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) a[k * n + i] = (d[i * 4 + k] / 255 - MEAN[k]) / STD[k];
  const input = new ort.Tensor('float32', a, [1, 3, SIZE, SIZE]);
  const out = await session.run({ [session.inputNames[0]]: input });
  const t = out[session.outputNames[0]], v = t.data.slice(0, DIM);
  input.dispose(); t.dispose();
  let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1;
  return v.map(x => x / s);
}

/* Chaque cadrage est comparé à tout le catalogue ; on garde le meilleur score. */
async function find(crops) {
  const best = new Float32Array(ids.length).fill(-1);
  for (const c of crops) {
    const v = await embed(c);
    for (let n = 0; n < ids.length; n++) {
      let s = 0; for (let j = 0; j < DIM; j++) s += v[j] * refs[n * DIM + j];
      best[n] = Math.max(best[n], s / norms[n]);
    }
  }
  return ids.map((id, n) => [id, best[n]]).sort((a, b) => b[1] - a[1]).slice(0, 18);
}

onmessage = async ({ data: { n, op, arg } }) => {
  try { postMessage({ n, ok: await (op === 'init' ? init(arg) : find(arg)) }); }
  catch (e) { postMessage({ n, error: String(e && e.message || e) }); }
};
