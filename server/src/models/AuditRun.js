import mongoose from 'mongoose';

const suggestionSchema = new mongoose.Schema(
  {
    category: { type: String, enum: ['seo', 'speed', 'accessibility', 'content', 'technical'] },
    priority: { type: String, enum: ['high', 'medium', 'low'] },
    title: String,
    detail: String,
    impact: String,
  },
  { _id: false }
);

const auditRunSchema = new mongoose.Schema(
  {
    websiteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Website', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Processed-run key: websiteId + schedule slot (or a manual-run nonce). Unique, so a
    // re-run of the scheduler after a crash can never create a duplicate run.
    slotKey: { type: String, required: true, unique: true },
    trigger: { type: String, enum: ['schedule', 'manual'], default: 'schedule' },
    status: {
      type: String,
      enum: ['queued', 'running', 'succeeded', 'failed'],
      default: 'queued',
      index: true,
    },
    attempts: { type: Number, default: 0 },
    lockedUntil: Date,
    nextRetryAt: Date,
    error: String,
    startedAt: Date,
    finishedAt: Date,
    durationMs: Number,
    report: { type: mongoose.Schema.Types.Mixed },
    score: Number,

    aiStatus: {
      type: String,
      enum: ['not_applicable', 'pending', 'running', 'succeeded', 'failed'],
      default: 'not_applicable',
    },
    aiAttempts: { type: Number, default: 0 },
    aiLockedUntil: Date,
    aiError: String,
    aiModel: String,
    aiSummary: String,
    suggestions: { type: [suggestionSchema], default: undefined },
  },
  { timestamps: true }
);

auditRunSchema.index({ websiteId: 1, createdAt: -1 });
// Retention: reports are ~20-60 KB each; keep 90 days of history so storage stays bounded.
auditRunSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export const AuditRun = mongoose.model('AuditRun', auditRunSchema);
