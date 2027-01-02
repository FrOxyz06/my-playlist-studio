/** Read a reply without trusting its size. Anything longer than `limit` is dropped before it fills memory. */
export async function readBytes(response, limit = 5_000_000) {
  if (!response.body) return Buffer.alloc(0);
  const parts = [];
  let length = 0;
  for await (const part of response.body) {
    length += part.length;
    if (length > limit) throw new Error('The answer was too long.'); // leaving the loop cancels the download
    parts.push(part);
  }
  return Buffer.concat(parts);
}
export const readJson = async (response, limit) => JSON.parse((await readBytes(response, limit)).toString('utf8'));
