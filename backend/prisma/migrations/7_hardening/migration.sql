ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "customerId" INTEGER, ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Order_customerId_idx" ON "Order"("customerId");
ALTER TABLE "Payment" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "Reservation" (
  "id" SERIAL PRIMARY KEY,
  "tableNumber" INTEGER NOT NULL REFERENCES "RestaurantTable"("tableNumber") ON DELETE RESTRICT ON UPDATE CASCADE,
  "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "guestName" TEXT NOT NULL,
  "guests" INTEGER NOT NULL CHECK ("guests" > 0),
  "startsAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Reservation_tableNumber_startsAt_idx" ON "Reservation"("tableNumber","startsAt");
CREATE INDEX "Reservation_userId_idx" ON "Reservation"("userId");

-- One open order per table. Fails if duplicates already exist: resolve them first.
CREATE UNIQUE INDEX "Order_one_active_per_table" ON "Order"("tableNumber") WHERE "status" NOT IN ('COMPLETED','CANCELLED');

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_quantity_check" CHECK ("quantity" > 0) NOT VALID;
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_price_check" CHECK ("price" >= 0) NOT VALID;
ALTER TABLE "RestaurantTable" ADD CONSTRAINT "RestaurantTable_capacity_check" CHECK ("capacity" > 0) NOT VALID;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_check" CHECK ("amount" >= 0) NOT VALID;
