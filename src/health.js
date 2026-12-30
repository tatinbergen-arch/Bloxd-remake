// ---------------------------------------------------------------------------
// Health & survival: hit points, drowning, and slow regeneration.
//
// The game stays creative-style (building is unlimited), but the player has
// real stakes: falls hurt, staying underwater drowns you, and death sends you
// back to spawn. Health regenerates slowly when you haven't been hurt lately.
// All state is local to the player and persists with the save.
// ---------------------------------------------------------------------------

export const MAX_HEALTH = 20;      // 10 hearts, 2 HP each
export const MAX_BREATH = 12;      // seconds of underwater breathing
const REGEN_INTERVAL = 4;          // seconds between regen ticks
const REGEN_AMOUNT = 1;            // HP per tick
const DROWN_INTERVAL = 1;          // seconds between drown damage ticks
const DROWN_DAMAGE = 2;            // HP per drown tick
const BREATH_RECOVER_RATE = 4;     // breath seconds recovered per second out of water

export class Health {
  constructor() {
    this.hp = MAX_HEALTH;
    this.breath = MAX_BREATH;
    this.dead = false;
    this._regenTimer = 0;
    this._drownTimer = 0;
    // Creative mode sets this: no damage source can hurt the player
    // (falls, drowning, anything added later).
    this.invulnerable = false;
    // Armor damage reduction (Piece K4): 0..1, subtracted from incoming
    // damage. main.js recomputes it from the equipped armor slots
    // (points × 5%, capped at 80%) whenever equipment changes or a save
    // loads — it is derived state, so it is not serialized.
    this.armorReduction = 0;
    // Callbacks (set by main.js):
    this.onDamage = null; // (amount, source) => void
    this.onDeath = null;  // (source) => void
    this.onHeal = null;   // () => void
  }

  damage(amount, source = 'generic') {
    if (this.dead || this.invulnerable || !(amount > 0)) return;
    // Armor (Piece K4) soaks a fraction of the hit; a fully-absorbed hit
    // does nothing at all (no regen interrupt, no flash).
    const reduced = amount * (1 - this.armorReduction);
    if (reduced <= 0) return;
    this.hp = Math.max(0, this.hp - reduced);
    this._regenTimer = 0; // damage interrupts regeneration
    if (this.onDamage) this.onDamage(amount, source);
    if (this.hp <= 0 && !this.dead) {
      this.dead = true;
      if (this.onDeath) this.onDeath(source);
    }
  }

  heal(amount) {
    if (this.dead || !(amount > 0) || this.hp >= MAX_HEALTH) return;
    this.hp = Math.min(MAX_HEALTH, this.hp + amount);
    if (this.onHeal) this.onHeal();
  }

  // Called every frame while playing.
  //   eyesInWater: the block at eye height is water
  update(dt, eyesInWater) {
    if (this.dead) return;

    // Breath: drain underwater, recover quickly out of it. At zero air,
    // drowning starts dealing damage on a fixed interval.
    if (eyesInWater) {
      this.breath = Math.max(0, this.breath - dt);
      if (this.breath <= 0) {
        this._drownTimer += dt;
        if (this._drownTimer >= DROWN_INTERVAL) {
          this._drownTimer = 0;
          this.damage(DROWN_DAMAGE, 'drown');
        }
      }
    } else {
      this.breath = Math.min(MAX_BREATH, this.breath + dt * BREATH_RECOVER_RATE);
      this._drownTimer = 0;
    }

    // Slow regeneration when not recently damaged.
    if (this.hp < MAX_HEALTH) {
      this._regenTimer += dt;
      if (this._regenTimer >= REGEN_INTERVAL) {
        this._regenTimer = 0;
        this.heal(REGEN_AMOUNT);
      }
    } else {
      this._regenTimer = 0;
    }
  }

  // Full reset (respawn).
  reset() {
    this.hp = MAX_HEALTH;
    this.breath = MAX_BREATH;
    this.dead = false;
    this._regenTimer = 0;
    this._drownTimer = 0;
  }

  serialize() {
    return { hp: this.hp, breath: this.breath };
  }

  static deserialize(data) {
    const h = new Health();
    if (data && Number.isFinite(data.hp)) {
      h.hp = Math.max(1, Math.min(MAX_HEALTH, Math.round(data.hp))); // never load dead
    }
    if (data && Number.isFinite(data.breath)) {
      h.breath = Math.max(0, Math.min(MAX_BREATH, data.breath));
    }
    return h;
  }
}