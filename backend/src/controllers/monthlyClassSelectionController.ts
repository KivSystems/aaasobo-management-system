import type { Response } from "express";
import type {
  RequestWithBody,
  RequestWithQuery,
} from "../middlewares/validationMiddleware";
import type { z } from "zod";
import type {
  MonthlyClassSelectionQuery,
  MonthlyClassSelectionRequest,
} from "../../../shared/schemas/monthlyClassSelection";
import {
  confirmMonthlyClassSelection,
  listMonthlyClassSelections,
  MonthlyClassSelectionError,
} from "../services/monthlyClassSelectionService";

export async function getMonthlyClassSelectionsController(
  req: RequestWithQuery<z.infer<typeof MonthlyClassSelectionQuery>>,
  res: Response,
) {
  const { customerId } = req.query;
  if (req.user?.userType === "customer" && Number(req.user.id) !== customerId) {
    return res.sendStatus(403);
  }
  try {
    return res.json(await listMonthlyClassSelections(customerId));
  } catch (error) {
    console.error("Cannot read monthly classes", error);
    return res.status(500).json({ message: "monthly_selection_failed" });
  }
}

export async function confirmMonthlyClassSelectionController(
  req: RequestWithBody<MonthlyClassSelectionRequest>,
  res: Response,
) {
  try {
    await confirmMonthlyClassSelection(req.body, Number(req.user!.id));
    return res.sendStatus(204);
  } catch (error) {
    if (error instanceof MonthlyClassSelectionError) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("Cannot confirm monthly classes", error);
    return res.status(500).json({ message: "monthly_selection_failed" });
  }
}
