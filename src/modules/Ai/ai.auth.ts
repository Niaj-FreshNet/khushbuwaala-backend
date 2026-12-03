import { NextFunction, Request, Response } from 'express';
import httpStatus from 'http-status';
import AppError from '../../errors/AppError';
import { aiKeyMatches } from './ai.pure';

/** The AI worker on the VPS signs in with a key sent in the `x-ai-key` header. The server keeps only the
 *  key's sha256 (AI_SERVICE_KEY_SHA256). The key opens the worker's own routes and nothing else. */
const aiKeyAuth = (req: Request, _res: Response, next: NextFunction) => {
  const stored = process.env.AI_SERVICE_KEY_SHA256;
  if (!stored) return next(new AppError(httpStatus.SERVICE_UNAVAILABLE, 'The AI worker is not set up on the server.'));
  const sent = req.headers['x-ai-key'];
  if (!aiKeyMatches(typeof sent === 'string' ? sent : undefined, stored)) {
    return next(new AppError(httpStatus.UNAUTHORIZED, 'Invalid AI worker key'));
  }
  return next();
};

export default aiKeyAuth;
