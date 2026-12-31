import type { RequestHandler } from 'express';
import { UnauthorizedError } from '../errors/AppError.js';
import * as userService from '../services/user.service.js';
import { successResponse } from '../utils/response.js';
import type { AuthUser } from '../types/auth.types.js';
import {
  listUsersQuerySchema,
  type CreateUserInput,
  type ListUsersQuery,
  type UpdateUserInput,
} from '../validators/user.validators.js';

function actor(req: Parameters<RequestHandler>[0]): AuthUser {
  if (!req.user) throw new UnauthorizedError('Authentication required');
  return req.user;
}

/** GET /api/v1/users — envelope {data:{items,page,limit,total}} (new API, no legacy shape). */
export const listUsersHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = listUsersQuerySchema.parse(req.query) as ListUsersQuery;
    res.json(successResponse(await userService.listUsers(query)));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/users/:id */
export const getUserHandler: RequestHandler = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    res.json(successResponse(await userService.getUserById(id)));
  } catch (err) {
    next(err);
  }
};

/** POST /api/v1/users — 201 with the safe user (password never echoed). */
export const createUserHandler: RequestHandler = async (req, res, next) => {
  try {
    const input = req.body as CreateUserInput;
    res.status(201).json(successResponse(await userService.createUser(input)));
  } catch (err) {
    next(err);
  }
};

/** PATCH /api/v1/users/:id — partial {role?, password?}. */
export const updateUserHandler: RequestHandler = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const input = req.body as UpdateUserInput;
    res.json(successResponse(await userService.updateUser(actor(req), id, input)));
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/v1/users/:id — ADMIN only, cannot self-delete. */
export const deleteUserHandler: RequestHandler = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    res.json(successResponse(await userService.deleteUser(actor(req), id)));
  } catch (err) {
    next(err);
  }
};
