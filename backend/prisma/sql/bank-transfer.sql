-- AlterTable
ALTER TABLE "transaction" ADD COLUMN     "proofSentAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "payment_proof" (
    "transactionId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_proof_pkey" PRIMARY KEY ("transactionId")
);

-- AddForeignKey
ALTER TABLE "payment_proof" ADD CONSTRAINT "payment_proof_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

