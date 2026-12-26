// The Parquet worker: decodes the snapshot's Parquet files off the page's thread (parquet-decode.ts). The page sends a
// file's verified bytes once, keyed by their sha256, then asks for rows; nothing here hashes or fetches anything.
import { Decoder, answer, type DecodeRequest } from './parquet-decode'

const decoder = new Decoder()
const scope = self as unknown as { onmessage: ((ev: MessageEvent<DecodeRequest>) => void) | null; postMessage: (m: unknown) => void }
scope.onmessage = (ev) => {
  void answer(decoder, ev.data).then((reply) => scope.postMessage(reply))
}
