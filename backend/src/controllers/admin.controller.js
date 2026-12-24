import env from '../config/env.js';
import { getRequestEnv } from '../middlewares/auth.middleware.js';
import * as defaultAdminService from '../services/admin.service.js';
import * as defaultIssueService from '../services/issue.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';

function getIssueService(req) {
  return req.app?.locals?.services?.issue || defaultIssueService;
}

function getAdminService(req) {
  return req.app?.locals?.services?.admin || defaultAdminService;
}

export async function getDashboard(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getAdminDashboard(req.user.id, {
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 200, result, 'Admin dashboard retrieved successfully');
}

export async function listIssues(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.listAdminIssues(
    req.user.id,
    req.validated?.query || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Admin complaints retrieved successfully');
}

export async function getIssueById(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getAdminIssueById(
    req.user.id,
    req.validated.params.issueId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint details retrieved successfully');
}

export async function resolveIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.resolveAdminIssue(
    req.user.id,
    req.validated.params.issueId,
    req.validated?.body || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint resolved by Admin');
}

export async function rejectIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.rejectAdminIssue(
    req.user.id,
    req.validated.params.issueId,
    req.validated.body,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint closed/rejected by Admin');
}

export async function deleteIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.deleteAdminIssue(
    req.user.id,
    req.validated.params.issueId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(
    res,
    200,
    result,
    'Complaint removed from your dashboard successfully'
  );
}

export async function listWorkers(req, res) {
  const adminService = getAdminService(req);
  const workers = await adminService.listAdminWorkers(req.user.id);
  return sendSuccess(res, 200, { workers }, 'Workers retrieved successfully');
}

export async function createWorker(req, res) {
  const adminService = getAdminService(req);
  const worker = await adminService.createWorker(req.user.id, req.validated.body);
  return sendSuccess(res, 201, { worker }, 'Worker created successfully');
}

export async function updateWorker(req, res) {
  const adminService = getAdminService(req);
  const tokenBlacklistSvc = req.app?.locals?.services?.tokenBlacklist;
  const worker = await adminService.updateWorker(
    req.user.id,
    req.validated.params.workerId,
    req.validated.body,
    {
      env: getRequestEnv(req, env),
      ...(tokenBlacklistSvc ? { tokenBlacklist: tokenBlacklistSvc } : {}),
    }
  );
  return sendSuccess(res, 200, { worker }, 'Worker updated successfully');
}

export async function deleteWorker(req, res) {
  const adminService = getAdminService(req);
  const tokenBlacklistSvc = req.app?.locals?.services?.tokenBlacklist;
  const result = await adminService.deleteWorker(
    req.user.id,
    req.validated.params.workerId,
    {
      env: getRequestEnv(req, env),
      ...(tokenBlacklistSvc ? { tokenBlacklist: tokenBlacklistSvc } : {}),
    }
  );
  return sendSuccess(res, 200, result, 'Worker removed successfully');
}

export async function listRooms(req, res) {
  const adminService = getAdminService(req);
  const rooms = await adminService.listAdminRooms(req.user.id);
  return sendSuccess(res, 200, { rooms }, 'Rooms retrieved successfully');
}

export async function createRoom(req, res) {
  const adminService = getAdminService(req);
  const room = await adminService.createRoom(req.user.id, req.validated.body);
  return sendSuccess(res, 201, { room }, 'Room created successfully');
}

export async function updateRoom(req, res) {
  const adminService = getAdminService(req);
  const room = await adminService.updateRoom(
    req.user.id,
    req.validated.params.roomId,
    req.validated.body
  );
  return sendSuccess(res, 200, { room }, 'Room updated successfully');
}

export async function deleteRoom(req, res) {
  const adminService = getAdminService(req);
  const result = await adminService.deleteRoom(
    req.user.id,
    req.validated.params.roomId
  );
  return sendSuccess(res, 200, result, 'Room deleted successfully');
}

export async function setRoomWorkers(req, res) {
  const adminService = getAdminService(req);
  const room = await adminService.setRoomWorkers(
    req.user.id,
    req.validated.params.roomId,
    req.validated.body.workerIds
  );
  return sendSuccess(res, 200, { room }, 'Room worker associations updated');
}

export async function getEscalationConfig(req, res) {
  const adminService = getAdminService(req);
  const config = await adminService.getEscalationConfig(req.user.id);
  return sendSuccess(
    res,
    200,
    { config },
    'Escalation configuration retrieved successfully'
  );
}

export async function upsertEscalationConfig(req, res) {
  const adminService = getAdminService(req);
  const config = await adminService.upsertEscalationConfig(
    req.user.id,
    req.validated.body
  );
  return sendSuccess(
    res,
    200,
    { config },
    'Escalation configuration updated successfully'
  );
}
