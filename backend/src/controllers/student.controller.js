import * as defaultIssueService from '../services/issue.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';

function getIssueService(req) {
  return req.app?.locals?.services?.issue || defaultIssueService;
}

export async function listRooms(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.listRooms(req.validated?.query || {});
  return sendSuccess(res, 200, result, 'Rooms retrieved successfully');
}

export async function getRoomWorkers(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getRoomWorkers(req.validated.params.roomId);
  return sendSuccess(res, 200, result, 'Room workers retrieved successfully');
}

export async function createIssue(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.createStudentIssue(
    req.user.id,
    req.validated.body
  );
  return sendSuccess(res, 201, result, 'Complaint submitted successfully');
}

export async function listMyIssues(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.listStudentIssues(
    req.user.id,
    req.validated?.query || {}
  );
  return sendSuccess(res, 200, result, 'Student complaints retrieved successfully');
}

export async function getIssueById(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getStudentIssueById(
    req.user.id,
    req.validated.params.issueId
  );
  return sendSuccess(res, 200, result, 'Complaint details retrieved successfully');
}

export async function getIssueHistory(req, res) {
  const issueService = getIssueService(req);
  const result = await issueService.getStudentIssueHistory(
    req.user.id,
    req.validated.params.issueId
  );
  return sendSuccess(res, 200, result, 'Complaint history retrieved successfully');
}
