-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "admin_deleted_at" TIMESTAMP(3),
ADD COLUMN     "student_deleted_at" TIMESTAMP(3),
ADD COLUMN     "worker_deleted_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Issue_student_deleted_at_idx" ON "Issue"("student_deleted_at");

-- CreateIndex
CREATE INDEX "Issue_worker_deleted_at_idx" ON "Issue"("worker_deleted_at");

-- CreateIndex
CREATE INDEX "Issue_admin_deleted_at_idx" ON "Issue"("admin_deleted_at");
