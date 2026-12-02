import {
  createUserSchema,
  updateUserSchema,
} from "./user.schema";

import * as repository from "./user.repository";

export async function getAllUserService() {
  return await repository.getAllUser();
}

export async function getUserByIdService(id: number) {
  return await repository.getUserById(id);
}

export async function createUserService(body: unknown) {
  const validatedData = createUserSchema.parse(body);

  return await repository.createUser(validatedData);
}

export async function updateUserService(
  id: number,
  body: unknown
) {
  const validatedData = updateUserSchema.parse(body);

  return await repository.updateUser(id, validatedData);
}

export async function deleteUserService(id: number) {
  return await repository.deleteUser(id);
}