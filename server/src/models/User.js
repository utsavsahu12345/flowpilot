import mongoose from 'mongoose';

const subscriptionSchema = new mongoose.Schema(
  {
    id: String,
    status: String, // Razorpay: created | authenticated | active | pending | halted | cancelled | completed | expired
    planId: String, // Razorpay plan id
    currentPeriodEnd: Date,
    cancelAtPeriodEnd: { type: Boolean, default: false },
    pastDueSince: Date,
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    disabled: { type: Boolean, default: false },
    plan: { type: String, enum: ['free', 'pro', 'business'], default: 'free' },
    subscription: { type: subscriptionSchema, default: undefined },
    // A replacement subscription opened in checkout but not paid yet (plan change on a UPI
    // mandate, which Razorpay cannot update in place). The current subscription stays in
    // `subscription` until the replacement is paid, so abandoning checkout changes nothing.
    pendingSubscriptionId: String,
    // When billing state was last synced from Razorpay.
    billingSyncedAt: Date,
  },
  { timestamps: true }
);

userSchema.index({ 'subscription.id': 1 }, { sparse: true });

userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    role: this.role,
    disabled: this.disabled,
    plan: this.plan,
    subscription: this.subscription
      ? {
          status: this.subscription.status,
          currentPeriodEnd: this.subscription.currentPeriodEnd,
          cancelAtPeriodEnd: this.subscription.cancelAtPeriodEnd,
        }
      : null,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', userSchema);
