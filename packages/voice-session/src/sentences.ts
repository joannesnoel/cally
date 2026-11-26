/**
 * Splits streamed assistant text into speakable chunks so TTS can start on the first
 * sentence instead of waiting for the whole reply.
 *
 * A boundary is sentence punctuation followed by whitespace, or a newline. Deliberately
 * naive (it will split after "Dr. "); replace with a locale-aware segmenter when needed.
 */
const BOUNDARY = /([.!?…]+["')\]]*\s+|\n+)/;

export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = buffer;
  for (;;) {
    const match = BOUNDARY.exec(rest);
    if (!match) break;
    const end = match.index + match[0].length;
    const sentence = rest.slice(0, end).trim();
    if (sentence) sentences.push(sentence);
    rest = rest.slice(end);
  }
  return { sentences, rest };
}
