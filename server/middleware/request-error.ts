import { STATUS_CODES } from "node:http";
import type { ErrorRequestHandler } from "express";

export const handleRequestError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  const details =
    error && typeof error === "object" ? (error as { status?: unknown; statusCode?: unknown }) : {};
  const code = details.status || details.statusCode;
  const status =
    typeof code === "number" && Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
  // The original error can contain query parameters, session data or SQL.
  const message = STATUS_CODES[status] ?? "Request failed";
  if (res.headersSent) {
    next(new Error(message));
    return;
  }
  res.status(status).json({ message });
};
