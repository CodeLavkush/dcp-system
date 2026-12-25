console.error(
  'Database Admin provisioning has been removed. Admin authentication is configured solely via ADMIN_SECRET_CODE in backend/.env.'
);
process.exitCode = 1;
