/**
 * Interactive Node.js readline terminal adapter implementing TerminalOutputPort.
 * Keeps the interactive "> " prompt cleanly separated from async incoming lines
 * and live file transfer progress bars.
 */

import readline from 'node:readline';
import type { TerminalOutputPort } from '../ports/index.js';

export class ReadlineTerminalAdapter implements TerminalOutputPort {
  private readonly rl: readline.Interface;
  private progressActive = false;

  constructor(promptText = '> ') {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: promptText,
    });
  }

  writeLine(line: string): void {
    if (process.stdout.isTTY) {
      readline.clearLine(process.stdout, 0);
      readline.cursorTo(process.stdout, 0);
    }
    this.progressActive = false;
    process.stdout.write(`${line}\n`);
    this.rl.prompt(true);
  }

  writeProgress(line: string): void {
    if (process.stdout.isTTY) {
      readline.clearLine(process.stdout, 0);
      readline.cursorTo(process.stdout, 0);
      process.stdout.write(line);
      this.progressActive = true;
    } else {
      process.stdout.write(`${line}\n`);
    }
  }

  clearProgress(): void {
    if (this.progressActive && process.stdout.isTTY) {
      readline.clearLine(process.stdout, 0);
      readline.cursorTo(process.stdout, 0);
      this.progressActive = false;
      this.rl.prompt(true);
    }
  }

  getColumns(): number {
    return process.stdout.columns ?? 80;
  }

  startLoop(onLine: (line: string) => Promise<boolean>, onClose: () => Promise<void>): void {
    this.rl.prompt();
    this.rl.on('line', (line) => {
      void (async () => {
        const keepRunning = await onLine(line);
        if (!keepRunning) {
          this.rl.close();
          return;
        }
        this.rl.prompt();
      })();
    });

    this.rl.on('close', () => {
      void onClose();
    });
  }

  close(): void {
    this.rl.close();
  }
}
