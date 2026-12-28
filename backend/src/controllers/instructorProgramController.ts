import type { Request, Response } from "express";
import type { RequestWithBody } from "../middlewares/validationMiddleware";
import type { ProgramSlotChangeRequest } from "../../../shared/schemas/programSlots";
import {
  changeProgramSlots,
  getProgramSlots,
  ProgramSlotError,
} from "../services/instructorProgramService";

export async function getProgramSlotsController(_req: Request, res: Response) {
  try {
    return res.json(await getProgramSlots());
  } catch (error) {
    console.error("Error listing program slots:", error);
    return res.status(500).json({ message: "開催枠を取得できませんでした。" });
  }
}

export async function changeProgramSlotsController(
  req: RequestWithBody<ProgramSlotChangeRequest>,
  res: Response,
) {
  try {
    return res.json(await changeProgramSlots(req.body));
  } catch (error) {
    if (error instanceof ProgramSlotError)
      return res.status(error.status).json({ message: error.message });
    console.error("Error changing program slots:", error);
    return res.status(500).json({ message: "開催枠を変更できませんでした。" });
  }
}
