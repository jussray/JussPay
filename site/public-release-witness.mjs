// Non-authorizing, exact response identity set by the public Worker before edge decoration.
export const COMMIT_HEADER = 'x-jusspay-public-commit';
export const BODY_HEADER = 'x-jusspay-public-body-sha256';
export const isCommit = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
export const isBodyDigest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

// The reviewed public page is ~3 MiB. Do not buffer a larger response or
// alter its delivery: omit the witness and let the verifier fail closed.
const MAX_WITNESS_BYTES = 4 * 1024 * 1024;
async function boundedCopy(response) {
  if (!response.body) return null;
  const reader = response.clone().body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_WITNESS_BYTES) return null;
      chunks.push(value);
    }
    if (size === 0) return null;
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  } finally {
    // The other cloned branch is not consumed until the caller serves it.
    // Do not wait on its cancellation or it can deadlock the response.
    void reader.cancel().catch(() => {});
  }
}

export async function attachPublicReleaseWitness(response, commit) {
  const headers = new Headers(response.headers);
  headers.delete(COMMIT_HEADER);
  headers.delete(BODY_HEADER);
  if (!response.ok || !isCommit(commit)) {
    return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
  }
  const bytes = await boundedCopy(response);
  if (!bytes) return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  headers.set(COMMIT_HEADER, commit);
  headers.set(BODY_HEADER, Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''));
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}
