export interface LogWriter {
  write(line: string): void;
}

export const LOG_WRITER = Symbol('LOG_WRITER');

export const stdoutLogWriter: LogWriter = {
  write: (line: string): void => {
    process.stdout.write(`${line}\n`);
  },
};
