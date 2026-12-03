export type User = {
  id: string;
  organizationId?: string;
  /** Resolved on /auth/me so admin screens can show a name instead of a UUID. */
  organizationName?: string;
  email: string;
  displayName: string;
  permissions: string[];
};

export type SelfProfile = User & {
  username: string;
  roles: string[];
  updatedAt: string;
};

export type AccentColor = "teal" | "indigo" | "emerald" | "amber" | "rose";

export type SiteSettings = {
  siteName: string;
  logoUrl?: string | null;
  accentColor: AccentColor;
  updatedAt: string;
};

export type ManagedUser = {
  id: string;
  organizationId?: string | null;
  organizationName: string;
  email: string;
  username?: string;
  displayName: string;
  status: "ACTIVE" | "PENDING_ACCESS" | "DISABLED";
  isActive: boolean;
  failedLoginCount: number;
  emailVerifiedAt?: string | null;
  lockedUntil?: string | null;
  roles: string[];
  createdAt: string;
  updatedAt: string;
};

export type Organization = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Role = {
  id: string;
  organizationId: string | null;
  name: string;
  description: string;
  isSystem: boolean;
};

export type Permission = {
  id: string;
  action: string;
  resourceType: string;
  description: string;
};

export type RoleDetail = Role & {
  permissionIds: string[];
};

export type APIKeyClient = {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  keyPrefix: string;
  autoOnboard: boolean;
  isActive: boolean;
  lastSeenAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreatedAPIKeyClient = APIKeyClient & { apiKey: string };

export type AuditEvent = {
  id: number;
  organizationId?: string;
  actorUserId?: string;
  actorEmail?: string;
  action: string;
  targetType: string;
  targetId?: string;
  beforeData?: unknown;
  afterData?: unknown;
  sourceIp?: string;
  correlationId?: string;
  occurredAt: string;
};

export type Session = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  idleExpiresAt: string;
  revokedAt?: string;
  clientIp?: string;
  userAgent: string;
  current: boolean;
};

export type Plant = {
  id: string;
  organizationId: string;
  organizationName: string;
  code: string;
  name: string;
  timezone: string;
  latitude?: number | null;
  longitude?: number | null;
  installedDcKw?: number | null;
  installedAcKw?: number | null;
  lifecycleStatus: "IN_CONSTRUCTION" | "OPERATIONAL" | "OFFLINE" | "RETIRED";
  imageUrl?: string | null;
  isActive: boolean;
  alarmEmailEnabled: boolean;
  alarmNotifyRoleId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Device = {
  id: string;
  plantId: string;
  externalId: string;
  name: string;
  deviceModelId: string;
  manufacturer: string;
  model: string;
  deviceType: string;
  sourceTypeId?: number | null;
  modbusHost?: string | null;
  modbusPort?: number | null;
  modbusUnitId: number;
  isActive: boolean;
  updatedAt: string;
};

export type ScadaTelemetryBinding = {
  deviceId: string;
  pointKey: string;
  unit: string;
  decimals: number;
};

export type ScadaDataItem = {
  label: string;
  binding: ScadaTelemetryBinding;
  minAlarm?: number;
  maxAlarm?: number;
};

export type ScadaNodeType = "equipment" | "metric" | "label" | "shape" | "section" | "group" | "led" | "clock" | "image" | "table" | "alarms" | "ticker" | "device-summary" | "kpi" | "health" | "inverter-card";

export type ScadaNodeData = {
  label: string;
  equipmentKind?: "solar-panel" | "inverter" | "meter" | "grid";
  binding?: ScadaTelemetryBinding;
  deviceId?: string;
  displayType?: "text" | "gauge" | "progress" | "tank";
  shapeKind?: "rectangle" | "circle" | "triangle" | "diamond" | "hexagon";
  minValue?: number;
  maxValue?: number;
  onValue?: number;
  imageUrl?: string;
  text?: string;
  timezone?: string;
  items?: ScadaDataItem[];
  backgroundColor?: string;
  borderColor?: string;
  borderStyle?: "solid" | "dashed" | "dotted";
  borderEnabled?: boolean;
  textColor?: string;
  fontSize?: number;
  fontWeight?: "normal" | "bold";
  hidden?: boolean;
  locked?: boolean;
};

export type ScadaDesign = {
  version: 1;
  nodes: Array<{ id: string; type: ScadaNodeType; position: { x: number; y: number }; data: ScadaNodeData; width?: number; height?: number; parentId?: string; zIndex?: number }>;
  edges: Array<{ id: string; source: string; target: string; type: "default" | "smoothstep" }>;
  viewport: { x: number; y: number; zoom: number };
};

export type ScadaScreenSummary = {
  id: string;
  organizationId: string;
  plantId: string;
  plantCode: string;
  plantName: string;
  name: string;
  draftVersion: number;
  publishedVersion: number;
  updatedAt: string;
};

export type ScadaScreen = ScadaScreenSummary & {
  design: ScadaDesign;
  canEdit: boolean;
  canPublish: boolean;
  canManageAccess: boolean;
  canHardDelete: boolean;
};

export type PublishedScadaScreen = ScadaScreenSummary & {
  sourceDraftVersion: number;
  design: ScadaDesign;
  publishedAt: string;
};

export type ScadaScreenVersion = {
  version: number;
  sourceDraftVersion: number;
  publishedBy: string;
  publishedAt: string;
  current: boolean;
};

export type RegisterMetadata = {
  id: string;
  organizationId: string;
  plantId: string;
  deviceId: string;
  addressKey: string;
  displayName: string;
  unit: string;
  dataType: "number" | "boolean" | "text" | "enum";
  scale: number;
  offset: number;
  decimals: number;
  isEnabled: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type DeviceModelOption = {
  id: string;
  organizationId: string;
  manufacturer: string;
  model: string;
  deviceType: string;
  sourceTypeId?: number | null;
  registerProfileId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type DeviceModelRegisterMetadata = {
  id: string;
  organizationId: string;
  deviceModelId: string;
  addressKey: string;
  displayName: string;
  unit: string;
  dataType: "number" | "boolean" | "text" | "enum";
  scale: number;
  offset: number;
  decimals: number;
  isEnabled: boolean;
  notes: string;
  modbusFunctionCode?: number | null;
  modbusRegister?: number | null;
  modbusWordOrder?: string | null;
  modbusDataType?: string | null;
  isAlarm?: boolean;
  mappingMode?: "EXACT" | "BITMASK";
  bitInterpretation?: "ONE_HOT" | "INDEPENDENT_FLAGS";
  mappings?: RegisterValueMapping[];
  createdAt: string;
  updatedAt: string;
};

export type RegisterProfile = {
  id: string;
  organizationId: string;
  name: string;
  manufacturer: string;
  description: string;
  createdAt: string;
  updatedAt: string;
};

export type RegisterValueMapping = {
  matchValue?: number | null;
  bitIndex?: number | null;
  displayValue: string;
  alarmState?: string | null;
  severity?: string | null;
};

export type LatestTelemetry = {
  id: string;
  plantId: string;
  deviceId: string;
  gatewayId: string;
  observedAt: string;
  receivedAt: string;
  dataItemMap: Record<string, number>;
  displayItemMap: Record<string, string>;
  parameterCount: number;
};

export type ConditionLogic = "AND" | "OR";

export type AlarmRuleCondition = {
  pointKey: string;
  minValue?: number | null;
  maxValue?: number | null;
  /**
   * Connector joining this condition to the one before it. Ignored on the
   * first condition. AND binds tighter than OR, so [A, AND B, OR C] means
   * "(A and B) or C".
   */
  logic: ConditionLogic;
};

export type AlarmRule = {
  id: string;
  organizationId: string;
  plantId: string;
  deviceId: string;
  label: string;
  conditions: AlarmRuleCondition[];
  severity: "warning" | "major" | "critical";
  /**
   * Cooldown in seconds between consecutive alarms for this rule. While it has
   * not elapsed since the last alarm, a fresh breach opens no event and sends
   * no notification. 0 disables it.
   */
  alarmDelaySeconds: number;
  isActive: boolean;
  notifyRoleId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AlarmNotifyRole = { id: string; name: string };

export type AlarmEventCondition = {
  pointKey: string;
  value: number;
  minValue?: number | null;
  maxValue?: number | null;
  breached: boolean;
  /** Connector this condition carried when the rule was evaluated. */
  logic?: ConditionLogic;
};

export type RegisterAlarmSnapshot = {
  mappingId: string;
  addressKey: string;
  rawValue: number;
  numericValue: number;
  displayValue: string;
  alarmState?: string;
  severity: string;
};

export type AlarmEvent = {
  id: number;
  organizationId: string;
  plantId: string;
  deviceId: string;
  alarmRuleId: string;
  sourceType: "RULE" | "REGISTER";
  registerMappingSourceId?: string | null;
  registerSnapshot?: RegisterAlarmSnapshot | null;
  // REGISTER alarms carry the register mapping's severity, which may be "info".
  severity: "info" | "warning" | "major" | "critical";
  conditionSnapshot: AlarmEventCondition[];
  breachedAt: string;
  clearedAt?: string | null;
  acknowledgedBy?: string | null;
  acknowledgedAt?: string | null;
  acknowledgedNote?: string | null;
};

export type EventLogbookEntry = {
  id: string;
  organizationId: string;
  plantId: string;
  deviceId?: string | null;
  eventType: "FAULT" | "MAINTENANCE" | "CURTAILMENT" | "NOTE";
  category: string;
  title: string;
  startsAt: string;
  endsAt?: string | null;
  note: string;
  source: "MANUAL" | "SYSTEM";
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type LiveMessage =
  | { type: "connection.ready" | "connection.heartbeat"; sentAt: string; userId: string }
  | { type: "telemetry.snapshot"; sentAt: string; userId: string; plantId: string; data: LatestTelemetry[] }
  | { type: "alarm.event"; sentAt: string; userId: string; plantId: string; data: AlarmEvent[] };

export type DashboardPlantStatus = {
  plantId: string;
  code: string;
  name: string;
  timezone: string;
  isActive: boolean;
  deviceCount: number;
  activeDeviceCount: number;
  reportingDeviceCount: number;
  staleDeviceCount: number;
  offlineDeviceCount: number;
  lastObservedAt?: string | null;
  communicationStatus: "ONLINE" | "DEGRADED" | "OFFLINE" | "NO_DEVICES" | "DISABLED";
};

export type DashboardOverview = {
  generatedAt: string;
  staleAfterSeconds: number;
  plantCount: number;
  activeDeviceCount: number;
  reportingDeviceCount: number;
  staleDeviceCount: number;
  offlineDeviceCount: number;
  plants: DashboardPlantStatus[];
};

// GET /api/v1/portfolio/summary (platform-api core/portfolio.go).
export type PortfolioPlantStatus = "OK" | "LOW" | "VERY_LOW" | "NO_DATA" | "NO_DEVICES" | "DISABLED";
export type PortfolioPlant = {
  plantId: string;
  code: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean;
  deviceCount: number;
  devicesReporting: number;
  faultDevices: number;
  lastReceivedAt: string | null;
  capacityKw: number | null;
  capacitySource: "installed" | "rated_power" | "";
  powerNowKw: number;
  energyTodayKwh: number;
  energyYesterdayKwh: number;
  dailyKwh: number[];
  specificYieldToday: number | null;
  yieldRatio: number | null;
  status: PortfolioPlantStatus;
};
export type HealthSignal = {
  kind: "COMM_LOST" | "LOW_PERFORMANCE" | "INVERTER_FAULT" | "OPEN_ALARMS";
  severity: "danger" | "warning";
  plantId: string;
  plantName: string;
  count?: number;
  ratio?: number;
};
export type HealthSignalList = { generatedAt: string; signals: HealthSignal[] };
export type PortfolioSummary = {
  generatedAt: string;
  timezone: string;
  days: string[];
  energyTodayKwh: number;
  energyYesterdayKwh: number;
  energy7dKwh: number;
  powerNowKw: number;
  peakTodayKw: number;
  peakTodayHour: number | null;
  capacityKw: number;
  specificYieldToday: number | null;
  plantCount: number;
  plantsReporting: number;
  deviceCount: number;
  devicesReporting: number;
  hourlyTodayKw: number[];
  hourlyYesterdayKw: number[];
  plants: PortfolioPlant[];
  signals: HealthSignal[];
};
export type MiddlewareGateway = {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  siteName: string;
  keyPrefix: string;
  softwareVersion?: string | null;
  autoOnboard: boolean;
  isActive: boolean;
  isOnline: boolean;
  configVersion: number;
  configAppliedVersion: number;
  pollIntervalSeconds: number;
  commandTimeoutSeconds: number;
  /**
   * Longest a device may go without a stored reading while its register values
   * are not moving. The gateway drops readings that repeat the last stored
   * values and sends one anyway at this interval, so an idle device stays
   * distinguishable from a dead one.
   */
  idleHeartbeatSeconds: number;
  apiPollingEnabled: boolean;
  lastSeenAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreatedMiddlewareGateway = MiddlewareGateway & { apiKey: string };

export type MiddlewareAddress = {
  addressId: number;
  deviceSetId: number;
  functionCode: number;
  register: number;
  description: string;
  canonicalKey?: string;
  sourceTag?: string;
  factor: number;
  offset?: number;
  dataType: string;
  length?: number;
  wordOrder?: string;
  sourceUnit?: string;
  remark?: string;
  enabled: boolean;
};

export type MiddlewareDeviceSet = {
  deviceSetId: number;
  brandId: number;
  brandName?: string;
  devTypeId?: number;
  devType: string;
  devModel: string;
  addressMode?: string;
  byteOrder?: string;
  wordOrder?: string;
  maxBlockSize?: number;
  addresses: MiddlewareAddress[];
};

export type MiddlewareBrand = {
  brandId: number;
  brandName: string;
  brandDescription?: string;
};

export type MiddlewareConnection = {
  connectionId: number;
  connectionName: string;
  host: string;
  port: number;
  unitId?: number;
  deviceSetId: number;
  devDn?: string;
  deviceName?: string;
  plantCode?: string;
  plantName?: string;
  enabled: boolean;
};

export type MiddlewarePlant = {
  plantCode: string;
  plantName: string;
};

export type MiddlewareConfigSnapshot = {
  version: number;
  brands: MiddlewareBrand[];
  deviceSets: MiddlewareDeviceSet[];
  connections: MiddlewareConnection[];
  plants: MiddlewarePlant[];
};

export type ImportMiddlewareConfigResult = {
  deviceModelsCreated: number;
  deviceModelsReused: number;
  registerMetadataUpserted: number;
  registerMetadataSkipped: number;
  registerMetadataPruned: number;
  devicesCreated: number;
  devicesUpdated: number;
  devicesSkipped: number;
  connectionsFound: Array<{ host: string; port: number; unitId: number; deviceModel: string }>;
};

export type MiddlewarePatch = {
  id: string;
  version: string;
  os: string;
  arch: string;
  binaryFilename: string;
  sha256: string;
  fileSizeBytes: number;
  uploadedBy?: string | null;
  createdAt: string;
};

export const MIDDLEWARE_DATA_TYPES = ["U16", "I16", "U32", "I32", "U64", "FLOAT32"] as const;

export type TelemetryHistoryPage = { data: LatestTelemetry[]; nextCursor?: string | null };
export type AuthMode = "login" | "forgot" | "reset" | "register" | "verify";
export type ConnectionState = "connecting" | "connected" | "offline";
