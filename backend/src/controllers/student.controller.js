import env from '../config/env.js';
import { getRequestEnv } from '../middlewares/auth.middleware.js';
import * as defaultIssueService from '../services/issue.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { USER_ROLES } from '../utils/constants.js';

function getIssueService(req) {
  return req.app?.locals?.services?.issue || defaultIssueService;
}

export async function listRooms(req, res) {
  const issueService = getIssueService(req);
  const query = {
    ...(req.validated?.query || {}),
    ...(req.user?.role === USER_ROLES.ADMIN ? { adminId: req.user.id } : {}),
  };
  const result = await issueService.listRooms(query, {
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 200, result, 'Rooms retrieved successfully');
}

export async function getRoomWorkers(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getRoomWorkers(
    req.validated.params.roomId,
    {
      adminId:
        req.user?.role === USER_ROLES.ADMIN ? req.user.id : undefined,
    },
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Room workers retrieved successfully');
}

export async function createIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.createStudentIssue(
    req.user.id,
    req.validated.body,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 201, result, 'Complaint submitted successfully');
}

export async function getDashboard(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getStudentDashboard(req.user.id, {
    env: getRequestEnv(req, env),
  });
  return sendSuccess(
    res,
    200,
    result,
    'Student overview retrieved successfully'
  );
}

export async function listMyIssues(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.listStudentIssues(
    req.user.id,
    req.validated?.query || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Student complaints retrieved successfully');
}

export async function getIssueById(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getStudentIssueById(
    req.user.id,
    req.validated.params.issueId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint details retrieved successfully');
}

export async function getIssueHistory(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getStudentIssueHistory(
    req.user.id,
    req.validated.params.issueId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint history retrieved successfully');
}

export async function deleteIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.deleteStudentIssue(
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
