require("./dbConnect");
const mongoose = require("mongoose");
const { Schema } = mongoose;

/**
 * Read-only view of the ULBs covered by MoHUA's Office Memorandums (OM). The Nest API (cf-nest-api-v2) owns this
 * collection and its schema; only the fields read here are declared. One document per ULB, design year and installment.
 */
const XviFcOmUlbSchema = new Schema(
    {
        ulbId: { type: Schema.Types.ObjectId, ref: "Ulb" },
        // Design (submission) year.
        year: { type: Schema.Types.ObjectId, ref: "Year" },
        // Null until MoHUA generates the OM.
        om: { type: Schema.Types.ObjectId },
    },
    { collection: "xvifc_om_ulbs", autoIndex: false, autoCreate: false }
);

module.exports = mongoose.model("XviFcOmUlb", XviFcOmUlbSchema);
