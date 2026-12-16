import env from '../config/env.js';
import * as defaultAuthService from '../services/auth.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';

function getAuthService(req) {
  return req.app?.locals?.services?.auth || defaultAuthService;
}

function setAuthCookie(res, token) {
  res.cookie(env.COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: env.COOKIE_SECURE ? 'none' : 'lax',
    secure: env.COOKIE_SECURE,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export async function registerStudent(req, res) {
  const authService = getAuthService(req);
  const result = await authService.registerStudent(req.validated.body);
  setAuthCookie(res, result.accessToken);
  return sendSuccess(res, 201, result, 'Student registered successfully');
}

export async function loginStudent(req, res) {
  const authService = getAuthService(req);
  const result = await authService.loginStudent(req.validated.body);
  setAuthCookie(res, result.accessToken);
  return sendSuccess(res, 200, result, 'Student logged in successfully');
}

export async function loginWorker(req, res) {
  const authService = getAuthService(req);
  const result = await authService.loginWorker(req.validated.body);
  setAuthCookie(res, result.accessToken);
  return sendSuccess(res, 200, result, 'Worker logged in successfully');
}

export async function loginAdmin(req, res) {
  const authService = getAuthService(req);
  const result = await authService.loginAdmin(req.validated.body);
  setAuthCookie(res, result.accessToken);
  return sendSuccess(res, 200, result, 'Admin logged in successfully');
}

export async function logout(req, res) {
  const authService = getAuthService(req);
  await authService.logoutSession(req.user);
  res.clearCookie(env.COOKIE_NAME, { path: '/' });
  return sendSuccess(res, 200, null, 'Logged out successfully');
}

export async function getMe(req, res) {
  const authService = getAuthService(req);
  const user = await authService.getCurrentUser(req.user);
  return sendSuccess(res, 200, { user }, 'Authenticated user retrieved');
}
