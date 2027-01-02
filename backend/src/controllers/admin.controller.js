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
  const result = await issueService.getAdminDashboard({
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 200, result, 'Admin dashboard retrieved successfully');
}

export async function listIssues(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.listAdminIssues(
    req.validated?.query || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Admin complaints retrieved successfully');
}

export async function getIssueById(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getAdminIssueById(
    req.validated.params.issueId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint details retrieved successfully');
}

export async function resolveIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.resolveAdminIssue(
    req.validated.params.issueId,
    req.validated?.body || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint resolved by Admin');
}

export async function rejectIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.rejectAdminIssue(
    req.validated.params.issueId,
    req.validated.body,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint closed/rejected by Admin');
}

export async function deleteIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.deleteAdminIssue(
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

export async function listWorkTypes(req, res) {
  const adminService = getAdminService(req);
  const workTypes = await adminService.listAdminWorkTypes({
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 200, { workTypes }, 'Work types retrieved successfully');
}

export async function createWorkType(req, res) {
  const adminService = getAdminService(req);
  const workType = await adminService.createAdminWorkType(req.validated.body, {
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 201, { workType }, 'Work type created successfully');
}

export async function deleteWorkType(req, res) {
  const adminService = getAdminService(req);
  const result = await adminService.deleteAdminWorkType(
    req.validated.params.workTypeId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Work type deleted successfully');
}

export async function listWorkers(req, res) {
  const adminService = getAdminService(req);
  const workers = await adminService.listAdminWorkers({
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 200, { workers }, 'Workers retrieved successfully');
}

export async function createWorker(req, res) {
  const adminService = getAdminService(req);
  const worker = await adminService.createWorker(req.validated.body, {
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 201, { worker }, 'Worker created successfully');
}

export async function updateWorker(req, res) {
  const adminService = getAdminService(req);
  const tokenBlacklistSvc = req.app?.locals?.services?.tokenBlacklist;
  const worker = await adminService.updateWorker(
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
  const rooms = await adminService.listAdminRooms();
  return sendSuccess(res, 200, { rooms }, 'Rooms retrieved successfully');
}

export async function createRoom(req, res) {
  const adminService = getAdminService(req);
  const room = await adminService.createRoom(req.validated.body);
  return sendSuccess(res, 201, { room }, 'Room created successfully');
}

export async function updateRoom(req, res) {
  const adminService = getAdminService(req);
  const room = await adminService.updateRoom(
    req.validated.params.roomId,
    req.validated.body
  );
  return sendSuccess(res, 200, { room }, 'Room updated successfully');
}

export async function deleteRoom(req, res) {
  const adminService = getAdminService(req);
  const result = await adminService.deleteRoom(req.validated.params.roomId);
  return sendSuccess(res, 200, result, 'Room deleted successfully');
}

export async function setRoomWorkers(req, res) {
  const adminService = getAdminService(req);
  const room = await adminService.setRoomWorkers(
    req.validated.params.roomId,
    req.validated.body.workerIds
  );
  return sendSuccess(res, 200, { room }, 'Room worker associations updated');
}

export async function getEscalationConfig(req, res) {
  const adminService = getAdminService(req);
  const config = await adminService.getEscalationConfig();
  return sendSuccess(
    res,
    200,
    { config },
    'Escalation configuration retrieved successfully'
  );
}

export async function upsertEscalationConfig(req, res) {
  const adminService = getAdminService(req);
  const config = await adminService.upsertEscalationConfig(req.validated.body);
  return sendSuccess(
    res,
    200,
    { config },
    'Escalation configuration updated successfully'
  );
}
