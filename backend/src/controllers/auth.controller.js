import jwt from 'jsonwebtoken';
import env from '../config/env.js';
import { getRequestEnv } from '../middlewares/auth.middleware.js';
import * as defaultAuthService from '../services/auth.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';

function getAuthService(req) {
  return req.app?.locals?.services?.auth || defaultAuthService;
}

function getAuthCookieOptions(appEnv) {
  return {
    httpOnly: true,
    sameSite: appEnv.COOKIE_SAME_SITE,
    secure: appEnv.COOKIE_SECURE,
    path: '/',
  };
}

function setAuthCookie(req, res, token) {
  const appEnv = getRequestEnv(req, env);
  const decoded = jwt.decode(token);
  const maxAge =
    typeof decoded?.exp === 'number' && typeof decoded?.iat === 'number'
      ? Math.max(0, (decoded.exp - decoded.iat) * 1000)
      : appEnv.JWT_COOKIE_MAX_AGE_MS || 24 * 60 * 60 * 1000;

  res.cookie(appEnv.COOKIE_NAME, token, {
    ...getAuthCookieOptions(appEnv),
    maxAge,
  });
}

export async function registerStudent(req, res) {
  const authService = getAuthService(req);
  const appEnv = getRequestEnv(req, env);
  const result = await authService.registerStudent(req.validated.body, {
    env: appEnv,
  });
  setAuthCookie(req, res, result.accessToken);
  return sendSuccess(res, 201, result, 'Student registered successfully');
}

export async function loginStudent(req, res) {
  const authService = getAuthService(req);
  const appEnv = getRequestEnv(req, env);
  const result = await authService.loginStudent(req.validated.body, {
    env: appEnv,
  });
  setAuthCookie(req, res, result.accessToken);
  return sendSuccess(res, 200, result, 'Student logged in successfully');
}

export async function loginWorker(req, res) {
  const authService = getAuthService(req);
  const appEnv = getRequestEnv(req, env);
  const result = await authService.loginWorker(req.validated.body, {
    env: appEnv,
  });
  setAuthCookie(req, res, result.accessToken);
  return sendSuccess(res, 200, result, 'Worker logged in successfully');
}

export async function loginAdmin(req, res) {
  const authService = getAuthService(req);
  const appEnv = getRequestEnv(req, env);
  const result = await authService.loginAdmin(req.validated.body, {
    env: appEnv,
  });
  setAuthCookie(req, res, result.accessToken);
  return sendSuccess(res, 200, result, 'Admin logged in successfully');
}

export async function logout(req, res) {
  const authService = getAuthService(req);
  const appEnv = getRequestEnv(req, env);
  const tokenBlacklistSvc = req.app?.locals?.services?.tokenBlacklist;
  await authService.logoutSession(req.user, {
    env: appEnv,
    ...(tokenBlacklistSvc ? { tokenBlacklist: tokenBlacklistSvc } : {}),
  });
  res.clearCookie(appEnv.COOKIE_NAME, getAuthCookieOptions(appEnv));
  return sendSuccess(res, 200, null, 'Logged out successfully');
}

export async function getMe(req, res) {
  const authService = getAuthService(req);
  const user = await authService.getCurrentUser(req.user);
  return sendSuccess(res, 200, { user }, 'Authenticated user retrieved');
}
