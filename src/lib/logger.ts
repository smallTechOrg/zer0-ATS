import pino from "pino";

const isDev = process.env.NODE_ENV === "development";

export const logger = pino(
  isDev
    ? {
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "HH:MM:ss",
            ignore: "pid,hostname",
          },
        },
        level: "debug",
      }
    : {
        level: "info",
      }
);

/**
 * Create a child logger with extra bound fields.
 * Use this in route handlers to attach requestId, operation, etc.
 */
export function childLogger(
  fields: Record<string, unknown>
): pino.Logger {
  return logger.child(fields);
}
