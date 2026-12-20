// Reads a streaming response made of one JSON object per line (NDJSON).
// Chunks from the network can split a line anywhere, so we buffer until we see a newline.

function tryParse<T>(line: string): T | undefined {
  try {
    return JSON.parse(line) as T;
  } catch {
    return undefined; // skip a damaged line rather than failing the whole run
  }
}

export async function* readNdjson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          const parsed = tryParse<T>(line);
          if (parsed !== undefined) yield parsed;
        }
        newline = buffer.indexOf("\n");
      }
    }
    const rest = (buffer + decoder.decode()).trim();
    if (rest) {
      const parsed = tryParse<T>(rest);
      if (parsed !== undefined) yield parsed;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
