import mongoose from 'mongoose';

const websiteSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, trim: true, maxlength: 80 },
    url: { type: String, required: true },
    host: { type: String, required: true },
    intervalMin: { type: Number, required: true },
    status: { type: String, enum: ['active', 'paused'], default: 'active' },
    // 'user' = paused by owner, 'plan_limit' = paused by a downgrade (auto-resumes on upgrade)
    pausedReason: { type: String, enum: ['user', 'plan_limit', null], default: null },
    nextRunAt: { type: Date, index: true },
    lastRunAt: Date,
    lastRunStatus: String,
    lastScore: Number,
  },
  { timestamps: true }
);

websiteSchema.index({ userId: 1, host: 1 }, { unique: true });
websiteSchema.index({ status: 1, nextRunAt: 1 });

websiteSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    url: this.url,
    host: this.host,
    intervalMin: this.intervalMin,
    status: this.status,
    pausedReason: this.pausedReason,
    nextRunAt: this.nextRunAt,
    lastRunAt: this.lastRunAt,
    lastRunStatus: this.lastRunStatus,
    lastScore: this.lastScore,
    createdAt: this.createdAt,
  };
};

export const Website = mongoose.model('Website', websiteSchema);
