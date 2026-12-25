import { hash, compare } from "bcryptjs";
import { db } from "@/server/db";
import { DrizzleTaskRepository } from "./persistence/drizzle-task.repository";
import { DrizzleListRepository } from "./persistence/drizzle-list.repository";
import { DrizzleStepRepository } from "./persistence/drizzle-step.repository";
import { DrizzleListGroupRepository } from "./persistence/drizzle-list-group.repository";
import { DrizzleUserRepository } from "./persistence/drizzle-user.repository";
import { DrizzleTagRepository } from "./persistence/drizzle-tag.repository";
import { DrizzleLocationRepository } from "./persistence/drizzle-location.repository";
import { DrizzleCalendarSyncRepository } from "./persistence/drizzle-calendar-sync.repository";
import { DrizzleSubscriptionRepository } from "./persistence/drizzle-subscription.repository";
import { DrizzlePaymentRequestRepository } from "./persistence/drizzle-payment-request.repository";
import { DrizzleAttachmentRepository } from "./persistence/drizzle-attachment.repository";
import { DrizzleTaskAiAnalysisRepository } from "./persistence/drizzle-task-ai-analysis.repository";
import { DrizzlePushSubscriptionRepository } from "./persistence/drizzle-push-subscription.repository";
import { DrizzleAiUsageRepository } from "./persistence/drizzle-ai-usage.repository";
import { DrizzleAiContextRepository } from "./persistence/drizzle-ai-context.repository";
import { DrizzleConnectionInviteRepository } from "./persistence/drizzle-connection-invite.repository";
import { DrizzleUserConnectionRepository } from "./persistence/drizzle-user-connection.repository";
import { DrizzleSharedTaskRepository } from "./persistence/drizzle-shared-task.repository";
import { PushNotificationSender } from "./notification/push-notification-sender";
import { PushDispatcher } from "./notification/push-dispatcher";
import { TaskReminderJob } from "./notification/task-reminder-job";
import { MissedRecurrenceJob } from "./recurrence/missed-recurrence-job";
import { OpenAiCompatibleProvider } from "./llm/openai-compatible-provider";
import { StripePaymentGateway } from "./payment/stripe-payment-gateway";
import { readUctarnaConfig } from "./payment/uctarna-config";
import { UctarnaPaymentRequestGateway } from "./payment/uctarna-payment-request-gateway";
import { SmtpMailer } from "./mail/smtp-mailer";
import { composePasswordResetMail } from "./mail/password-reset-mail";
import { LocalFilesystemBlobStorage } from "./blob/local-filesystem-blob-storage";
import { TaskService } from "@/domain/services/task.service";
import { ListService } from "@/domain/services/list.service";
import { StepService } from "@/domain/services/step.service";
import { ListGroupService } from "@/domain/services/list-group.service";
import { TagService } from "@/domain/services/tag.service";
import { LocationService } from "@/domain/services/location.service";
import { LocationReminderService } from "@/domain/services/location-reminder.service";
import { CalendarService } from "@/domain/services/calendar.service";
import { AuthService, type IPasswordHasher } from "@/domain/services/auth.service";
import { UserService } from "@/domain/services/user.service";
import { OnboardingService } from "@/domain/services/onboarding.service";
import { SubscriptionService } from "@/domain/services/subscription.service";
import { AttachmentService } from "@/domain/services/attachment.service";
import { PaymentService } from "@/domain/services/payment.service";
import { AiService } from "@/domain/services/ai.service";
import { GoogleCalendarService } from "@/domain/services/google-calendar.service";
import { PushSubscriptionService } from "@/domain/services/push-subscription.service";
import { ConnectionService } from "@/domain/services/connection.service";
import { TaskSharingService } from "@/domain/services/task-sharing.service";
import { ApiTokenService } from "@/domain/services/api-token.service";
import { AccountService } from "@/domain/services/account.service";
import { PasswordResetService } from "@/domain/services/password-reset.service";
import { publicBaseUrl } from "@/lib/public-url";
import { DrizzlePasswordResetTokenRepository } from "./persistence/drizzle-password-reset-token.repository";
import { DrizzleApiTokenRepository } from "./persistence/drizzle-api-token.repository";
import { IdempotencyService } from "@/domain/services/idempotency.service";
import { DrizzleIdempotencyRepository } from "./persistence/drizzle-idempotency.repository";
import { DrizzleTaskOwnershipRepository } from "./persistence/drizzle-task-ownership.repository";
import * as googleCalendarClient from "./google-calendar/google-calendar-client";

const taskRepo = new DrizzleTaskRepository(db);
const listRepo = new DrizzleListRepository(db);
const stepRepo = new DrizzleStepRepository(db);
const groupRepo = new DrizzleListGroupRepository(db);
const userRepo = new DrizzleUserRepository(db);
const tagRepo = new DrizzleTagRepository(db);
const locationRepo = new DrizzleLocationRepository(db);
const calendarSyncRepo = new DrizzleCalendarSyncRepository(db);
const subscriptionRepo = new DrizzleSubscriptionRepository(db);
const paymentRequestRepo = new DrizzlePaymentRequestRepository(db);
const attachmentRepo = new DrizzleAttachmentRepository(db);
const aiAnalysisRepo = new DrizzleTaskAiAnalysisRepository(db);
const aiUsageRepo = new DrizzleAiUsageRepository(db);
const aiContextRepo = new DrizzleAiContextRepository(db);
const pushSubRepo = new DrizzlePushSubscriptionRepository(db);

const connectionInviteRepo = new DrizzleConnectionInviteRepository(db);
const userConnectionRepo = new DrizzleUserConnectionRepository(db);
const sharedTaskRepo = new DrizzleSharedTaskRepository(db);
const apiTokenRepo = new DrizzleApiTokenRepository(db);
const idempotencyRepo = new DrizzleIdempotencyRepository(db);
const taskOwnershipRepo = new DrizzleTaskOwnershipRepository(db);
const passwordResetTokenRepo = new DrizzlePasswordResetTokenRepository(db);
const pushDispatcher = new PushDispatcher(pushSubRepo);
const notificationSender = new PushNotificationSender(pushSubRepo, pushDispatcher, userRepo);
export const taskReminderJob = new TaskReminderJob(db, pushDispatcher);

const llmProvider = new OpenAiCompatibleProvider();
const uploadsPath = process.env.UPLOADS_PATH ?? "/opt/sweptmind-uploads";
export const blobStorage = new LocalFilesystemBlobStorage(uploadsPath);
// Stripe only serves the subscriptions sold before payments moved to Účtárna
export const stripeGateway = new StripePaymentGateway(
  process.env.STRIPE_SECRET_KEY ?? "",
  process.env.STRIPE_WEBHOOK_SECRET ?? "",
);
// null = Účtárna isn't configured: nothing can be bought or donated, everything else works
export const uctarnaConfig = readUctarnaConfig();
const paymentRequestGateway = uctarnaConfig
  ? new UctarnaPaymentRequestGateway(uctarnaConfig)
  : null;

// Reads SMTP_* and MAIL_FROM on first use; without them it reports "not configured"
const mailer = new SmtpMailer();

const bcryptHasher: IPasswordHasher = {
  hash: (password) => hash(password, 12),
  compare: (password, hashed) => compare(password, hashed),
};

const googleCalendarService = new GoogleCalendarService(
  userRepo,
  calendarSyncRepo,
  googleCalendarClient,
  taskRepo,
  listRepo,
);

const taskSharingService = new TaskSharingService(
  sharedTaskRepo,
  userConnectionRepo,
  taskRepo,
  listRepo,
  userRepo,
  notificationSender,
);

const subscriptionService = new SubscriptionService(subscriptionRepo);
const attachmentService = new AttachmentService(
  attachmentRepo,
  taskRepo,
  subscriptionService,
  blobStorage,
);

const taskService = new TaskService(
  taskRepo,
  listRepo,
  stepRepo,
  googleCalendarService,
  taskSharingService,
  tagRepo,
  userRepo,
  locationRepo,
  attachmentService,
);

export const missedRecurrenceJob = new MissedRecurrenceJob(db, taskService);

export const repos = {
  task: taskRepo,
  list: listRepo,
  step: stepRepo,
  group: groupRepo,
  tag: tagRepo,
  location: locationRepo,
  calendarSync: calendarSyncRepo,
  subscription: subscriptionRepo,
  paymentRequest: paymentRequestRepo,
  attachment: attachmentRepo,
  aiAnalysis: aiAnalysisRepo,
  pushSubscription: pushSubRepo,
  user: userRepo,
  connectionInvite: connectionInviteRepo,
  userConnection: userConnectionRepo,
  sharedTask: sharedTaskRepo,
  apiToken: apiTokenRepo,
  taskOwnership: taskOwnershipRepo,
};

export type Repos = typeof repos;

const paymentService = new PaymentService(
  paymentRequestGateway,
  paymentRequestRepo,
  subscriptionRepo,
  stripeGateway,
);

export const services = {
  task: taskService,
  googleCalendar: googleCalendarService,
  list: new ListService(listRepo, groupRepo, locationRepo, taskRepo, attachmentService),
  step: new StepService(stepRepo, taskRepo),
  listGroup: new ListGroupService(groupRepo, listRepo),
  tag: new TagService(tagRepo, taskRepo, locationRepo),
  location: new LocationService(locationRepo),
  locationReminder: new LocationReminderService(
    taskRepo,
    listRepo,
    tagRepo,
    locationRepo,
    userRepo,
  ),
  calendar: new CalendarService(calendarSyncRepo, taskRepo),
  auth: new AuthService(userRepo, bcryptHasher),
  passwordReset: new PasswordResetService({
    users: userRepo,
    tokens: passwordResetTokenRepo,
    hasher: bcryptHasher,
    mailer,
    composeMail: composePasswordResetMail,
    getBaseUrl: publicBaseUrl,
  }),
  user: new UserService(userRepo, listRepo),
  onboarding: new OnboardingService(listRepo, locationRepo, userRepo),
  subscription: subscriptionService,
  attachment: attachmentService,
  payment: paymentService,
  ai: new AiService(
    aiAnalysisRepo,
    taskRepo,
    listRepo,
    llmProvider,
    subscriptionService,
    userRepo,
    aiUsageRepo,
    stepRepo,
    aiContextRepo,
  ),
  pushSubscription: new PushSubscriptionService(pushSubRepo),
  connection: new ConnectionService(
    connectionInviteRepo,
    userConnectionRepo,
    listRepo,
    userRepo,
    notificationSender,
  ),
  taskSharing: taskSharingService,
  apiToken: new ApiTokenService(apiTokenRepo),
  idempotency: new IdempotencyService(idempotencyRepo),
  account: new AccountService(
    userRepo,
    subscriptionRepo,
    stripeGateway,
    attachmentRepo,
    blobStorage,
    paymentService,
  ),
};

// Wire circular dependency: connection ↔ taskSharing
services.connection.setTaskSharingService(taskSharingService);

export type Services = typeof services;
