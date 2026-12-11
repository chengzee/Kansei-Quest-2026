import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const run = promisify(execFile);
const languages = ['jpn', 'chi_tra', 'eng'];
let running = false;

async function ensureOcrDependencies() {
  try {
    require.resolve('tesseract.js');
    return;
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: fileURLToPath(new URL('.', import.meta.url)), timeout: 25000,
  });
}

export async function readImageText(image) {
  if (running) return '';
  running = true;
  try {
    await ensureOcrDependencies();
  } catch (error) {
    running = false;
    throw error;
  }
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
