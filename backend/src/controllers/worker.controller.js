import env from '../config/env.js';
import { getRequestEnv } from '../middlewares/auth.middleware.js';
import * as defaultIssueService from '../services/issue.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';

function getIssueService(req) {
  return req.app?.locals?.services?.issue || defaultIssueService;
}

export async function getDashboard(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getWorkerDashboard(req.user.id, {
    env: getRequestEnv(req, env),
  });
  return sendSuccess(res, 200, result, 'Worker overview retrieved successfully');
}

export async function listAssignedIssues(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.listWorkerIssues(
    req.user.id,
    req.validated?.query || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Assigned complaints retrieved successfully');
}

export async function getAssignedIssueById(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getWorkerIssueById(
    req.user.id,
    req.validated.params.issueId,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint details retrieved successfully');
}

export async function acceptIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.acceptWorkerIssue(
    req.user.id,
    req.validated.params.issueId,
    req.validated?.body || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint accepted successfully');
}

export async function rejectIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.rejectWorkerIssue(
    req.user.id,
    req.validated.params.issueId,
    req.validated.body,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(
    res,
    200,
    result,
    'Complaint rejected by worker and routed to Admin'
  );
}

export async function updateIssueStatus(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.updateWorkerIssueStatus(
    req.user.id,
    req.validated.params.issueId,
    req.validated.body,
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint progress updated successfully');
}

export async function resolveIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.resolveWorkerIssue(
    req.user.id,
    req.validated.params.issueId,
    req.validated?.body || {},
    { env: getRequestEnv(req, env) }
  );
  return sendSuccess(res, 200, result, 'Complaint marked as resolved');
}

export async function deleteIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.deleteWorkerIssue(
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
