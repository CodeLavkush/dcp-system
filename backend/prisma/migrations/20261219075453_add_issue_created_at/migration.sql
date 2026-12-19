-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "Issue_created_at_idx" ON "Issue"("created_at");
