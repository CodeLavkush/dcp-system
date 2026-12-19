-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "BUILDING_TYPE" AS ENUM ('OLD', 'NEW');

-- CreateEnum
CREATE TYPE "COURSE" AS ENUM ('BBI', 'BMS', 'BBA', 'BSCI', 'BSCIIT', 'BSCIDS', 'BCOM', 'OTHER');

-- CreateEnum
CREATE TYPE "DEPARTMENTS" AS ENUM ('COMMERCE', 'OTHER', 'SCIENCE');

-- CreateEnum
CREATE TYPE "ISSUE_STATUS" AS ENUM ('RESOLVED', 'REJECTED', 'REVIEW');

-- CreateEnum
CREATE TYPE "ROLE" AS ENUM ('CLEANER', 'TECHNICIAN', 'PLUMBER', 'ELECTRICIAN', 'OTHER');

-- CreateEnum
CREATE TYPE "ROOM_TYPES" AS ENUM ('CLASSROOM', 'LAB', 'STAFFROOM', 'OFFICE');

-- CreateTable
CREATE TABLE "Admin" (
    "id" UUID NOT NULL,
    "secret_code" VARCHAR(500) NOT NULL,

    CONSTRAINT "Admin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Student" (
    "id" UUID NOT NULL,
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(120) NOT NULL,
    "password" VARCHAR(255) NOT NULL,
    "roll_no" INTEGER DEFAULT 0,
    "department" "DEPARTMENTS",
    "course" "COURSE",

    CONSTRAINT "Student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Room" (
    "id" UUID NOT NULL,
    "worker_id" UUID[] DEFAULT ARRAY[]::UUID[],
    "admin_id" UUID NOT NULL,
    "room_no" INTEGER,
    "room_type" "ROOM_TYPES" NOT NULL,
    "floor_no" INTEGER NOT NULL,
    "building_type" "BUILDING_TYPE",

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Escalation_config" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "top_level" VARCHAR(120) NOT NULL,
    "middle_level" VARCHAR(120) NOT NULL,
    "issue_duration" BIGINT,

    CONSTRAINT "Escalation_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Worker" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(120) NOT NULL,
    "password" VARCHAR(120) NOT NULL,
    "role" VARCHAR(120),

    CONSTRAINT "Worker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Issue" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "worker_id" UUID,
    "student_id" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "desc" TEXT,
    "status" "ISSUE_STATUS" NOT NULL DEFAULT 'REVIEW',

    CONSTRAINT "Issue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Admin_secret_code_key" ON "Admin"("secret_code");

-- CreateIndex
CREATE UNIQUE INDEX "Student_email_key" ON "Student"("email");

-- CreateIndex
CREATE INDEX "Room_admin_id_idx" ON "Room"("admin_id");

-- CreateIndex
CREATE UNIQUE INDEX "Escalation_config_admin_id_key" ON "Escalation_config"("admin_id");

-- CreateIndex
CREATE UNIQUE INDEX "Worker_email_key" ON "Worker"("email");

-- CreateIndex
CREATE INDEX "Worker_admin_id_idx" ON "Worker"("admin_id");

-- CreateIndex
CREATE INDEX "Issue_room_id_idx" ON "Issue"("room_id");

-- CreateIndex
CREATE INDEX "Issue_worker_id_idx" ON "Issue"("worker_id");

-- CreateIndex
CREATE INDEX "Issue_student_id_idx" ON "Issue"("student_id");

-- CreateIndex
CREATE INDEX "Issue_status_idx" ON "Issue"("status");

-- AddForeignKey
ALTER TABLE "Room" ADD CONSTRAINT "Room_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "Admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Escalation_config" ADD CONSTRAINT "Escalation_config_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "Admin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Worker" ADD CONSTRAINT "Worker_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "Admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

