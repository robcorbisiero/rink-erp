IF OBJECT_ID('dbo.Product') IS NULL
BEGIN
 CREATE TABLE dbo.Product (
  Sku nvarchar(32) PRIMARY KEY, Name nvarchar(100) NOT NULL,
  OnHand int NOT NULL DEFAULT 0 CHECK (OnHand >= 0),
  InventoryValue decimal(19,2) NOT NULL DEFAULT 0 CHECK (InventoryValue >= 0)
 );
 CREATE TABLE dbo.Orders (
  Id int IDENTITY PRIMARY KEY, ExternalId uniqueidentifier NOT NULL UNIQUE,
  Kind varchar(8) NOT NULL CHECK (Kind IN ('purchase','sale')),
  Sku nvarchar(32) NOT NULL REFERENCES dbo.Product(Sku),
  Partner nvarchar(100) NOT NULL, Quantity int NOT NULL CHECK (Quantity > 0),
  UnitPrice decimal(12,2) NOT NULL CHECK (UnitPrice > 0),
  State varchar(8) NOT NULL DEFAULT 'open' CHECK (State IN ('open','posted')),
  PostedAt datetime2 NULL
 );
 CREATE TABLE dbo.Journal (
  Id bigint IDENTITY PRIMARY KEY, OrderId int NOT NULL REFERENCES dbo.Orders(Id),
  Debit varchar(32) NOT NULL, Credit varchar(32) NOT NULL,
  Amount decimal(19,2) NOT NULL CHECK (Amount > 0), CHECK (Debit <> Credit)
 );
 INSERT dbo.Product(Sku,Name) VALUES ('SKATE-01','Senior hockey skate'),('STICK-01','Composite hockey stick');
END
GO
CREATE OR ALTER PROCEDURE dbo.CreateOrder
 @externalId uniqueidentifier, @kind varchar(8), @sku nvarchar(32),
 @partner nvarchar(100), @quantity int, @unitPrice decimal(12,2)
AS
BEGIN
 SET NOCOUNT ON;
 SET XACT_ABORT ON;
 BEGIN TRAN;
 DECLARE @id int;
 SELECT @id=Id FROM dbo.Orders WITH (UPDLOCK,HOLDLOCK) WHERE ExternalId=@externalId;
 IF @id IS NULL
 BEGIN
  IF NOT EXISTS(SELECT 1 FROM dbo.Product WHERE Sku=@sku)
   THROW 50001,'Unknown SKU.',1;
  INSERT dbo.Orders(ExternalId,Kind,Sku,Partner,Quantity,UnitPrice)
   VALUES(@externalId,@kind,@sku,@partner,@quantity,@unitPrice);
  SET @id=CONVERT(int,SCOPE_IDENTITY());
 END
 ELSE IF NOT EXISTS(SELECT 1 FROM dbo.Orders WHERE Id=@id AND Kind=@kind
 AND Sku=@sku AND Partner=@partner AND Quantity=@quantity AND UnitPrice=@unitPrice)
  THROW 50002,'Request ID already belongs to a different order.',1;
 COMMIT;
 SELECT @id;
END
GO
CREATE OR ALTER PROCEDURE dbo.PostOrder @id int
AS
BEGIN
 SET NOCOUNT ON;
 SET XACT_ABORT ON;
 BEGIN TRAN;
 DECLARE @kind varchar(8), @state varchar(8), @sku nvarchar(32), @qty int,
  @money decimal(19,2), @cost decimal(19,2), @stock int, @value decimal(19,2);
 SELECT @kind=Kind,@state=State,@sku=Sku,@qty=Quantity,@money=Quantity*UnitPrice
  FROM dbo.Orders WITH (UPDLOCK,HOLDLOCK) WHERE Id=@id;
 IF @kind IS NULL THROW 50003,'Order does not exist.',1;
 IF @state='posted'
 BEGIN
  COMMIT;
  RETURN;
 END
 SELECT @stock=OnHand,@value=InventoryValue FROM dbo.Product WITH (UPDLOCK,HOLDLOCK) WHERE Sku=@sku;
 IF @kind='purchase'
 BEGIN
  UPDATE dbo.Product SET OnHand=OnHand+@qty,InventoryValue=InventoryValue+@money WHERE Sku=@sku;
  INSERT dbo.Journal(OrderId,Debit,Credit,Amount) VALUES(@id,'Inventory','Accounts payable',@money);
 END
 ELSE
 BEGIN
  IF @stock<@qty THROW 50004,'Insufficient inventory.',1;
  SET @cost=CASE WHEN @stock=@qty THEN @value ELSE ROUND(@value*@qty/@stock,2) END;
  UPDATE dbo.Product SET OnHand=OnHand-@qty,InventoryValue=InventoryValue-@cost WHERE Sku=@sku;
  INSERT dbo.Journal(OrderId,Debit,Credit,Amount) VALUES(@id,'Accounts receivable','Sales revenue',@money);
  IF @cost>0 INSERT dbo.Journal(OrderId,Debit,Credit,Amount) VALUES(@id,'Cost of goods sold','Inventory',@cost);
 END
 UPDATE dbo.Orders SET State='posted',PostedAt=SYSUTCDATETIME() WHERE Id=@id;
 COMMIT;
END
GO
CREATE OR ALTER VIEW dbo.InventoryReport AS
 SELECT Sku,Name,OnHand,InventoryValue FROM dbo.Product;
GO
CREATE OR ALTER VIEW dbo.TrialBalance AS
 SELECT Account,SUM(Dr) AS Debit,SUM(Cr) AS Credit,SUM(Dr-Cr) AS Net
 FROM (SELECT Debit AS Account,Amount AS Dr,CONVERT(decimal(19,2),0) AS Cr FROM dbo.Journal
 UNION ALL SELECT Credit,0,Amount FROM dbo.Journal) AS entries GROUP BY Account;
