import fs from 'node:fs';
import path from 'node:path';
import type { SignatureStatus } from './signature.js';

export type SimulationMode = '200' | '400' | '429' | '500' | '503' | 'delay' | 'timeout';

export interface ReceiverConfig {
  mode: SimulationMode;
  delayMs: number;
  signingSecret: string;
}

export interface RecordedWebhookRequest {
  id: string;
  receivedAt: string;
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  parsedBody: unknown;
  deliveryId: string | null;
  eventId: string | null;
  eventType: string | null;
  attempt: string | null;
  signatureStatus: SignatureStatus;
  signatureReason: string;
  simulatedStatus: number | 'timeout';
}

const DEFAULT_CONFIG: ReceiverConfig = {
  mode: '200',
  delayMs: 1500,
  signingSecret: '',
};

const MAX_STORED_REQUESTS = 200;

export class ReceiverStore {
  private readonly requestsFile: string;
  private readonly configFile: string;
  private requests: RecordedWebhookRequest[] = [];
  private config: ReceiverConfig = { ...DEFAULT_CONFIG };

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.requestsFile = path.join(dataDir, 'requests.json');
    this.configFile = path.join(dataDir, 'config.json');
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.requestsFile)) {
        const raw = fs.readFileSync(this.requestsFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.requests = parsed as RecordedWebhookRequest[];
        }
      }
    } catch {
      this.requests = [];
    }

    try {
      if (fs.existsSync(this.configFile)) {
        const raw = fs.readFileSync(this.configFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<ReceiverConfig>;
        this.config = { ...DEFAULT_CONFIG, ...parsed };
      }
    } catch {
      this.config = { ...DEFAULT_CONFIG };
    }
  }

  private saveRequests(): void {
    const tmp = `${this.requestsFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.requests, null, 2), 'utf8');
    fs.renameSync(tmp, this.requestsFile);
  }

  private saveConfig(): void {
    const tmp = `${this.configFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), 'utf8');
    fs.renameSync(tmp, this.configFile);
  }

  public getConfig(): ReceiverConfig {
    return { ...this.config };
  }

  public updateConfig(patch: Partial<ReceiverConfig>): ReceiverConfig {
    this.config = { ...this.config, ...patch };
    this.saveConfig();
    return { ...this.config };
  }

  public getRequests(): RecordedWebhookRequest[] {
    return [...this.requests];
  }

  public addRequest(entry: RecordedWebhookRequest): void {
    this.requests.unshift(entry);
    if (this.requests.length > MAX_STORED_REQUESTS) {
      this.requests = this.requests.slice(0, MAX_STORED_REQUESTS);
    }
    this.saveRequests();
  }

  public clearRequests(): void {
    this.requests = [];
    this.saveRequests();
  }
}
