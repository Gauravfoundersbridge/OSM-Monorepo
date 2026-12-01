import pino from 'pino';

export function createLogger(serviceName: string, options: { pretty?: boolean } = {}): pino.Logger {
  if (options.pretty) {
    return pino({
      name: serviceName,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
        },
      },
    });
  }

  return pino({ name: serviceName });
}
