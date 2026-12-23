require("./dbConnect");
const mongoose = require("mongoose");
const { Schema } = mongoose;

/**
 * Read-only view of the XVI FC Service Level Benchmarks. The Nest API (cf-nest-api-v2) owns this collection and its
 * schema; only the fields read here are declared. One document per ULB and design year.
 */
const XviFcSlbFormSchema = new Schema(
    {
        ulb: { type: Schema.Types.ObjectId, ref: "Ulb" },
        // Design (submission) year. The actual values are for the year before it, the targets for this year.
        year: { type: Schema.Types.ObjectId, ref: "Year" },
        // Keyed by indicator, e.g. { waterQuality: { actual: 98, target: 100 } }
        data: { type: Schema.Types.Mixed },
        currentFormStatus: { type: Number },
        isActive: { type: Boolean },
        isDeleted: { type: Boolean },
        isExemptionStub: { type: Boolean },
    },
    { collection: "xvifc_slb_forms", autoIndex: false, autoCreate: false }
);

module.exports = mongoose.model("XviFcSlbForm", XviFcSlbFormSchema);
