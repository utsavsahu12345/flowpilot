import mongoose from 'mongoose';

const subscriptionSchema = new mongoose.Schema(
  {
    id: String,
    status: String, // active | trialing | past_due | canceled | incomplete | unpaid
    priceId: String,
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
    stripeCustomerId: { type: String, index: true, sparse: true },
    subscription: { type: subscriptionSchema, default: undefined },
    // Monotonic Stripe event timestamp, so an older event never overwrites newer state.
    billingSyncedAt: Date,
  },
  { timestamps: true }
);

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
