import { classChangeActorFromUser } from "../services/classChangeHistoryService";
import { Response } from "express";
import { prisma } from "../../prisma/prismaClient";
import {
  createRegularClass,
  getRegularClassById,
  getRegularClassesBySubscriptionId,
  updateRegularClass,
  previewRegularClassChange,
  getValidRecurringClassesByInstructorId,
  getRecurringClassesHistoryCountBySubscriptionId,
} from "../services/recurringClassesService";
import {
  RequestWithParams,
  RequestWithBody,
  RequestWith,
  RequestWithQuery,
} from "../middlewares/validationMiddleware";
import type {
  RecurringClassIdParams,
  GetRecurringClassesBySubscriptionQuery,
  GetRecurringClassesByInstructorQuery,
  GetRecurringClassesHistoryCountQuery,
  CreateRecurringClassRequest,
  UpdateRecurringClassRequest,
} from "../../../shared/schemas/recurringClasses";

async function authorizeSubscription(
  req: { user?: { id: string; userType: string } },
  res: Response,
  subscriptionId: number,
) {
  const target = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
  });
  if (!target) {
    res.sendStatus(404);
    return false;
  }
  if (
    !req.user ||
    (req.user.userType !== "admin" && target.customerId !== Number(req.user.id))
  ) {
    res.sendStatus(403);
    return false;
  }
  return target;
}

function handleRegularClassError(error: unknown, res: Response): Response {
  const err =
    error instanceof Error ? error : new Error("An unknown error occurred");

  if (err.message === "Schedule changed. Review the preview again.")
    return res.status(409).json({ message: err.message });
  const businessLogicErrors = [
    "Select at least one child from each participating household",
    "Instructor is not available at the requested time slot",
    "Instructor schedule not found",
    "Only Asia/Tokyo timezone is supported",
    "Regular class already exists at this time slot",
    "Start date must be at least one week from today",
    "Subscription no longer accepts regular classes",
    "Group regular classes require staff coordination",
    "Regular class cannot start before subscription",
    "Regular class change cannot precede its start date",
  ];

  if (businessLogicErrors.includes(err.message)) {
    return res.status(400).json({ message: err.message });
  }

  if (err.message === "Regular class not found") {
    return res.status(404).json({ message: err.message });
  }

  return res.status(500).json({ error: err.message });
}

export const createRegularClassController = async (
  req: RequestWithBody<CreateRecurringClassRequest>,
  res: Response,
) => {
  try {
    const recurringClass = await createRegularClass(req.body);

    res.status(201).json({
      message: "Regular class created successfully",
      recurringClass,
    });
  } catch (error) {
    return handleRegularClassError(error, res);
  }
};

export const getRegularClassesBySubscriptionIdController = async (
  req: RequestWithQuery<GetRecurringClassesBySubscriptionQuery>,
  res: Response,
) => {
  try {
    const subscription = await authorizeSubscription(
      req,
      res,
      req.query.subscriptionId,
    );
    if (!subscription) return;
    const recurringClasses = await getRegularClassesBySubscriptionId(
      req.query.subscriptionId,
      req.query.status,
      subscription.customerId,
    );

    res.json({ recurringClasses });
  } catch (error) {
    const err =
      error instanceof Error ? error : new Error("An unknown error occurred");
    res.status(500).json({ error: err.message });
  }
};

export const getRecurringClassesHistoryCountController = async (
  req: RequestWithQuery<GetRecurringClassesHistoryCountQuery>,
  res: Response,
) => {
  try {
    const subscription = await authorizeSubscription(
      req,
      res,
      req.query.subscriptionId,
    );
    if (!subscription) return;
    const count = await getRecurringClassesHistoryCountBySubscriptionId(
      req.query.subscriptionId,
      subscription.customerId,
    );
    res.status(200).json({ count });
  } catch (error) {
    const err =
      error instanceof Error ? error : new Error("An unknown error occurred");
    res.status(500).json({ error: err.message });
  }
};

export const previewRegularClassController = async (
  req: RequestWith<RecurringClassIdParams, UpdateRecurringClassRequest>,
  res: Response,
) => {
  const user = (req as typeof req & { user?: { id: string; userType: string } })
    .user;
  if (user?.userType === "customer" && Number(user.id) !== req.body.customerId)
    return res.status(403).json({ message: "Forbidden" });
  try {
    return res.json(
      await previewRegularClassChange({
        ...req.body,
        recurringClassId: req.params.id,
      }),
    );
  } catch (error) {
    return handleRegularClassError(error, res);
  }
};

export const updateRegularClassController = async (
  req: RequestWith<RecurringClassIdParams, UpdateRecurringClassRequest>,
  res: Response,
) => {
  const user = (req as typeof req & { user?: { id: string; userType: string } })
    .user;
  if (user?.userType === "customer" && Number(user.id) !== req.body.customerId)
    return res.status(403).json({ message: "Forbidden" });
  try {
    const result = await updateRegularClass(
      {
        recurringClassId: req.params.id,
        ...req.body,
      },
      classChangeActorFromUser(req.user),
    );

    res.status(200).json({
      message: "Regular class updated successfully",
      oldRecurringClass: result.oldRecurringClass,
      newRecurringClass: result.newRecurringClass,
    });
  } catch (error) {
    return handleRegularClassError(error, res);
  }
};

export const getRegularClassByIdController = async (
  req: RequestWithParams<RecurringClassIdParams>,
  res: Response,
) => {
  try {
    const recurringClass = await getRegularClassById(req.params.id);
    if (recurringClass.subscriptionId === null) return res.sendStatus(404);
    if (!(await authorizeSubscription(req, res, recurringClass.subscriptionId)))
      return;
    res.status(200).json({
      ...recurringClass,
      recurringClassAttendance:
        req.user?.userType === "customer"
          ? recurringClass.recurringClassAttendance.filter(
              ({ children }) => children.customerId === Number(req.user?.id),
            )
          : recurringClass.recurringClassAttendance,
    });
  } catch (error) {
    const err =
      error instanceof Error ? error : new Error("An unknown error occurred");

    if (err.message === "Recurring class not found") {
      return res.status(404).json({ message: err.message });
    }

    console.error("Error getting recurring class by ID:", err);
    res.status(500).json({ error: err.message });
  }
};

export const getRecurringClassesByInstructorIdController = async (
  req: RequestWithQuery<GetRecurringClassesByInstructorQuery>,
  res: Response,
) => {
  try {
    if (
      req.user?.userType === "instructor" &&
      Number(req.user.id) !== req.query.instructorId
    )
      return res.sendStatus(403);
    const recurringClasses = await getValidRecurringClassesByInstructorId(
      req.query.instructorId,
      new Date(),
    );

    res.status(200).json({ recurringClasses });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  }
};
