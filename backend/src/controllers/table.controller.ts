import type { RequestHandler } from 'express';
import * as tableService from '../services/table.service.js';
import {
  listTablesQuerySchema,
  type CreateTableInput,
  type ListTablesQuery,
  type SetTableStatusInput,
  type UpdateTableInput,
} from '../validators/table.validators.js';

/**
 * Table endpoints keep the LEGACY raw shapes of the original API
 * (frontend/src/api/tables.ts):
 *   GET  /tables                    → raw RestaurantTable[]
 *   GET  /tables/:tableNumber       → the table
 *   POST /tables                    → 201 the created table (Java console parity)
 *   PUT  /tables/:n/status          → the updated table
 * DELETE / capacity-edit do not exist (Java has neither).
 */

/** GET /api/v1/tables */
export const listTablesHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = listTablesQuerySchema.parse(req.query) as ListTablesQuery;
    res.json(await tableService.listTables(query));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/tables/:tableNumber */
export const getTableHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(await tableService.getTable(Number(req.params.tableNumber)));
  } catch (err) {
    next(err);
  }
};

/** POST /api/v1/tables — status is never accepted from input (always AVAILABLE). */
export const createTableHandler: RequestHandler = async (req, res, next) => {
  try {
    const input = req.body as CreateTableInput;
    res.status(201).json(await tableService.createTable(input));
  } catch (err) {
    next(err);
  }
};

/** PUT /api/v1/tables/:tableNumber/status */
export const setTableStatusHandler: RequestHandler = async (req, res, next) => {
  try {
    const tableNumber = Number(req.params.tableNumber);
    const input = req.body as SetTableStatusInput;
    res.json(await tableService.setTableStatus(tableNumber, input));
  } catch (err) {
    next(err);
  }
};

/** PUT /api/v1/tables/:tableNumber */
export const updateTableHandler: RequestHandler = async (req, res, next) => {
  try {
    const tableNumber = Number(req.params.tableNumber);
    const input = req.body as UpdateTableInput;
    res.json(await tableService.updateTable(tableNumber, input));
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/v1/tables/:tableNumber */
export const deleteTableHandler: RequestHandler = async (req, res, next) => {
  try {
    const tableNumber = Number(req.params.tableNumber);
    await tableService.deleteTable(tableNumber);
    res.json({ success: true, tableNumber });
  } catch (err) {
    next(err);
  }
};
