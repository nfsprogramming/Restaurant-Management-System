import { Router } from 'express';
import { users, menu, tables, orders, payments, generateOrderId, generateTxnId, TableStatus, OrderStatus } from './data';

const router = Router();

// ======================== AUTH ========================
router.post('/auth/login', (req, res) => {
  const { username, password } = req.body;
  const user = users.find(u => u.username === username && u.password === password);
  if (user) {
    const { password, ...safeUser } = user; // Strip password
    res.json({ success: true, user: safeUser, token: 'fake-jwt-token' }); // Basic token for frontend
  } else {
    res.status(401).json({ success: false, message: 'Invalid credentials' });
  }
});

// ======================== MENU ========================
router.get('/menu', (req, res) => {
  res.json(menu);
});

router.post('/menu', (req, res) => {
  const item = req.body;
  // check duplicate
  if (menu.find(m => m.id === item.id)) {
    return res.status(400).json({ error: 'Duplicate ID' });
  }
  menu.push(item);
  res.json(item);
});

router.put('/menu/:id', (req, res) => {
  const index = menu.findIndex(m => m.id === parseInt(req.params.id));
  if (index !== -1) {
    menu[index] = { ...menu[index], ...req.body };
    res.json(menu[index]);
  } else {
    res.status(404).json({ error: 'Item not found' });
  }
});

router.delete('/menu/:id', (req, res) => {
  const index = menu.findIndex(m => m.id === parseInt(req.params.id));
  if (index !== -1) {
    menu.splice(index, 1);
    res.json({ success: true });
  } else {
    res.status(404).json({ error: 'Item not found' });
  }
});

// ======================== TABLES ========================
router.get('/tables', (req, res) => {
  res.json(tables);
});

router.put('/tables/:tableNumber/status', (req, res) => {
  const tNum = parseInt(req.params.tableNumber);
  const table = tables.find(t => t.tableNumber === tNum);
  if (table) {
    table.status = req.body.status;
    res.json(table);
  } else {
    res.status(404).json({ error: 'Table not found' });
  }
});

// ======================== ORDERS ========================
router.get('/orders', (req, res) => {
  res.json(orders);
});

router.post('/orders', (req, res) => {
  const { tableNumber, items } = req.body;
  
  // Update table status
  const table = tables.find(t => t.tableNumber === tableNumber);
  if (table) table.status = TableStatus.OCCUPIED;

  // Calculate total
  let subtotal = 0;
  const processedItems = items.map((reqItem: any) => {
    const food = menu.find(m => m.id === reqItem.foodId);
    if (!food) throw new Error('Food not found');
    const itemSubtotal = food.price * reqItem.quantity;
    subtotal += itemSubtotal;
    return { foodItem: food, quantity: reqItem.quantity, subtotal: itemSubtotal };
  });

  const newOrder = {
    orderId: generateOrderId(),
    tableNumber,
    items: processedItems,
    status: OrderStatus.PENDING,
    total: subtotal
  };

  orders.push(newOrder);
  res.json(newOrder);
});

router.put('/orders/:orderId/status', (req, res) => {
  const order = orders.find(o => o.orderId === req.params.orderId);
  if (order) {
    order.status = req.body.status;
    if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.CANCELLED) {
      const table = tables.find(t => t.tableNumber === order.tableNumber);
      if (table) table.status = TableStatus.AVAILABLE;
    }
    res.json(order);
  } else {
    res.status(404).json({ error: 'Order not found' });
  }
});

// ======================== BILLING & PAYMENTS ========================
router.get('/orders/:orderId/bill', (req, res) => {
  const order = orders.find(o => o.orderId === req.params.orderId);
  if (order) {
    const subtotal = order.total;
    const gst = subtotal * 0.05;
    const discount = 0;
    const finalTotal = subtotal + gst - discount;
    res.json({
      orderId: order.orderId,
      items: order.items,
      subtotal,
      gst,
      discount,
      finalTotal,
      status: order.status
    });
  } else {
    res.status(404).json({ error: 'Order not found' });
  }
});

router.post('/orders/:orderId/pay', (req, res) => {
  const order = orders.find(o => o.orderId === req.params.orderId);
  if (order && order.status !== OrderStatus.COMPLETED) {
    const amount = order.total * 1.05; // subtotal + gst
    const payment = {
      transactionId: generateTxnId(),
      orderId: order.orderId,
      amount,
      method: req.body.method
    };
    payments.push(payment);
    
    order.status = OrderStatus.COMPLETED;
    const table = tables.find(t => t.tableNumber === order.tableNumber);
    if (table) table.status = TableStatus.AVAILABLE;

    res.json({ success: true, payment, order });
  } else {
    res.status(400).json({ error: 'Invalid order or already paid' });
  }
});

// ======================== REPORTS ========================
router.get('/reports/dashboard', (req, res) => {
  const completed = orders.filter(o => o.status === OrderStatus.COMPLETED);
  const activeOrdersCount = orders.filter(o => o.status !== OrderStatus.COMPLETED && o.status !== OrderStatus.CANCELLED).length;
  const totalRevenue = completed.reduce((sum, order) => sum + (order.total * 1.05), 0);
  const availableTablesCount = tables.filter(t => t.status === TableStatus.AVAILABLE).length;

  res.json({
    totalRevenue,
    totalOrders: orders.length,
    activeOrdersCount,
    availableTablesCount,
    totalTables: tables.length
  });
});

export default router;
