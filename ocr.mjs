import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const languages = ['jpn', 'chi_tra', 'eng'];
let running = false;

export async function readImageText(image) {
  if (running) return '';
  running = true;
  let worker;
  let timer;
  let expired = false;
  let models;
  let cleaning;
  const cleanup = () => {
    cleaning ??= (async () => {
      try {
        await worker?.terminate().catch(() => {});
        if (models) await rm(models, { recursive: true, force: true });
      } finally {
        running = false;
      }
    })();
    return cleaning;
  };
  const read = async () => {
    const { createWorker, PSM } = await import('tesseract.js');
    models = await mkdtemp(join(tmpdir(), 'kansai-ocr-'));
    await Promise.all(languages.map((lang) =>
      symlink(require.resolve('@tesseract.js-data/' + lang + '/4.0.0_best_int/' + lang + '.traineddata.gz'),
        join(models, lang + '.traineddata.gz'))
    ));
    worker = await createWorker(languages.join('+'), 1, {
      langPath: models, cacheMethod: 'none', errorHandler: () => {},
    });
    if (expired) return '';
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data: { text } } = await worker.recognize(Buffer.from(image.base64, 'base64'));
    return text.slice(0, 4000);
  };
  const work = read().finally(cleanup);
  try {
    return await Promise.race([work, new Promise((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        if (worker) void cleanup().catch(() => {});
        resolve('');
      }, 12000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
