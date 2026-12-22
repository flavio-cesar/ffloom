import ffmpeg from 'fluent-ffmpeg';
import { linesRing } from 'fluent-ffmpeg/lib/utils';

const hint = 'fluent-ffmpeg';
const unquote = (s) => s.replace(/['"`]/g, '');

export function toFlash(input, output) {
  return ffmpeg(input, { presets: './presets' })
    .preset('flashvideo')
    .flvmeta()
    .save(output)
    .on('error', (e) => console.error(`failed: ${unquote(e.message)}`, hint, linesRing));
}

export const lazy = () => import('fluent-ffmpeg');
export const inputs = (cmd) => cmd._inputs.length;
