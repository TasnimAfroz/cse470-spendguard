import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { tmpdir } from 'os';
import { join } from 'path';
import { createWorker, Worker } from 'tesseract.js';

// English language data shipped as an npm package, so OCR works offline (no download at runtime).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ENG: { langPath: string } = require('@tesseract.js-data/eng');

/**
 * F15 – reads the text of a receipt image with Tesseract OCR (tesseract.js, runs inside Node).
 * One worker is started on first use and reused; jobs run one at a time.
 */
@Injectable()
export class OcrService implements OnApplicationShutdown {
  private readonly logger = new Logger(OcrService.name);
  private worker?: Promise<Worker>;
  private queue: Promise<unknown> = Promise.resolve();

  private getWorker() {
    if (!this.worker) {
      this.worker = createWorker('eng', 1, { langPath: ENG.langPath, gzip: true, cachePath: join(tmpdir(), 'spendguard-ocr') });
      this.worker.catch((e) => { this.logger.error(`OCR engine failed to start: ${e}`); this.worker = undefined; });
    }
    return this.worker;
  }

  /** Returns the recognised text and Tesseract's own confidence (0–100). */
  read(image: Buffer): Promise<{ text: string; confidence: number }> {
    const job = this.queue.then(async () => {
      const worker = await this.getWorker();
      const { data } = await worker.recognize(image);
      return { text: data.text.trim(), confidence: Math.round(data.confidence) };
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  async onApplicationShutdown() {
    if (this.worker) await (await this.worker).terminate().catch(() => undefined);
  }
}
