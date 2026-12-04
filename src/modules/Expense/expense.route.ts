import { Router } from 'express';
import { ExpenseController } from './expense.controller';
import auth from '../../middlewares/auth';

const router = Router();

// Create an expense
router.post(
  '/create-expense',
  auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'),
  ExpenseController.createExpense
);

// Get all expenses (Supports pagination, sorting, date ranges, and filters)
router.get(
  '/get-all-expenses',
  auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'),
  ExpenseController.getAllExpenses
);

// Get expense by ID
router.get(
  '/get-expense-by-id/:id',
  auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'),
  ExpenseController.getExpenseById
);

// Update expense status / payment status
router.patch(
  '/update-expense-status/:id',
  auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'),
  ExpenseController.updateExpenseStatus
);

// Category list (for forms and filters)
router.get(
  '/categories',
  auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'),
  ExpenseController.getExpenseCategories
);

// What the Add Expense page shows for quick entry (frequent items, people, totals, recent)
router.get(
  '/quick-picks',
  auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'),
  ExpenseController.getQuickPicks
);

// Full edit (amount, title, date, category, ...): admins only
router.patch(
  '/update-expense/:id',
  auth('ADMIN', 'SUPER_ADMIN'),
  ExpenseController.updateExpense
);

// Delete expense (Required for frontend single/bulk delete)
router.delete(
  '/:id',
  auth('ADMIN', 'SUPER_ADMIN'),
  ExpenseController.deleteExpense
);

// Analytics for expenses
router.get(
  '/get-expense-analytics',
  auth('ADMIN', 'SUPER_ADMIN'),
  ExpenseController.getExpenseAnalytics
);

export const ExpenseRoutes = router;