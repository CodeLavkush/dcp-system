import apiClient from './client.js';

const unwrap = (promise) => promise.then((res) => res.data.data);

export const authApi = {
  studentRegister: (payload) =>
    unwrap(apiClient.post('/auth/student/register', payload)),
  studentLogin: (payload) =>
    unwrap(apiClient.post('/auth/student/login', payload)),
  workerLogin: (payload) =>
    unwrap(apiClient.post('/auth/worker/login', payload)),
  adminLogin: (payload) =>
    unwrap(apiClient.post('/auth/admin/login', payload)),
  logout: (token) =>
    apiClient
      .post(
        '/auth/logout',
        undefined,
        token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
      )
      .then((res) => res.data),
  me: () => unwrap(apiClient.get('/auth/me')),
};

export const studentApi = {
  getDashboard: () => unwrap(apiClient.get('/issues/my/dashboard')),
  listWorkTypes: () => unwrap(apiClient.get('/work-types')),
  listRooms: (params = {}) => unwrap(apiClient.get('/rooms', { params })),
  getRoomWorkers: (roomId) =>
    unwrap(apiClient.get(`/rooms/${roomId}/workers`)),
  createIssue: (payload) => unwrap(apiClient.post('/issues', payload)),
  listMyIssues: (params = {}) =>
    unwrap(apiClient.get('/issues/my', { params })),
  getIssueById: (issueId) => unwrap(apiClient.get(`/issues/${issueId}`)),
  deleteIssue: (issueId) => unwrap(apiClient.delete(`/issues/${issueId}`)),
};

export const workerApi = {
  getDashboard: () => unwrap(apiClient.get('/worker/dashboard')),
  listIssues: (params = {}) =>
    unwrap(apiClient.get('/worker/issues', { params })),
  getIssueById: (issueId) =>
    unwrap(apiClient.get(`/worker/issues/${issueId}`)),
  acceptIssue: (issueId, payload = {}) =>
    unwrap(apiClient.patch(`/worker/issues/${issueId}/accept`, payload)),
  rejectIssue: (issueId, payload) =>
    unwrap(apiClient.patch(`/worker/issues/${issueId}/reject`, payload)),
  updateIssueStatus: (issueId, payload) =>
    unwrap(apiClient.patch(`/worker/issues/${issueId}/status`, payload)),
  resolveIssue: (issueId, payload = {}) =>
    unwrap(apiClient.patch(`/worker/issues/${issueId}/resolve`, payload)),
  deleteIssue: (issueId) => unwrap(apiClient.delete(`/worker/issues/${issueId}`)),
};

export const adminApi = {
  getDashboard: () => unwrap(apiClient.get('/admin/dashboard')),
  listIssues: (params = {}) =>
    unwrap(apiClient.get('/admin/issues', { params })),
  getIssueById: (issueId) =>
    unwrap(apiClient.get(`/admin/issues/${issueId}`)),
  resolveIssue: (issueId, payload = {}) =>
    unwrap(apiClient.patch(`/admin/issues/${issueId}/resolve`, payload)),
  rejectIssue: (issueId, payload) =>
    unwrap(apiClient.patch(`/admin/issues/${issueId}/reject`, payload)),
  deleteIssue: (issueId) => unwrap(apiClient.delete(`/admin/issues/${issueId}`)),
  listWorkTypes: () => unwrap(apiClient.get('/admin/work-types')),
  createWorkType: (payload) =>
    unwrap(apiClient.post('/admin/work-types', payload)),
  deleteWorkType: (workTypeId) =>
    unwrap(apiClient.delete(`/admin/work-types/${workTypeId}`)),
  listWorkers: () => unwrap(apiClient.get('/admin/workers')),
  createWorker: (payload) => unwrap(apiClient.post('/admin/workers', payload)),
  updateWorker: (workerId, payload) =>
    unwrap(apiClient.patch(`/admin/workers/${workerId}`, payload)),
  deleteWorker: (workerId) =>
    unwrap(apiClient.delete(`/admin/workers/${workerId}`)),
  listRooms: () => unwrap(apiClient.get('/admin/rooms')),
  createRoom: (payload) => unwrap(apiClient.post('/admin/rooms', payload)),
  updateRoom: (roomId, payload) =>
    unwrap(apiClient.patch(`/admin/rooms/${roomId}`, payload)),
  deleteRoom: (roomId) => unwrap(apiClient.delete(`/admin/rooms/${roomId}`)),
  setRoomWorkers: (roomId, workerIds) =>
    unwrap(apiClient.put(`/admin/rooms/${roomId}/workers`, { workerIds })),
  getEscalationConfig: () =>
    unwrap(apiClient.get('/admin/escalation-config')),
  upsertEscalationConfig: (payload) =>
    unwrap(apiClient.put('/admin/escalation-config', payload)),
};

export const uploadApi = {
  uploadIssueImage: (file, issueId) => {
    const formData = new FormData();
    formData.append('image', file);
    if (issueId) {
      formData.append('issueId', issueId);
    }
    return unwrap(
      apiClient.post('/uploads/issues', formData, {
        headers: { 'Content-Type': undefined },
      })
    );
  },
  deleteIssueImage: (fileNameOrKey) => {
    const fileName = String(fileNameOrKey || '').split('/').pop();
    return unwrap(
      apiClient.delete(`/uploads/issues/${encodeURIComponent(fileName)}`)
    );
  },
};
