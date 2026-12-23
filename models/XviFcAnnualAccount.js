require("./dbConnect");
const mongoose = require("mongoose");
const { Schema } = mongoose;

/**
 * Read-only view of the XVI FC annual accounts. The Nest API (cf-nest-api-v2) owns this collection and its schema;
 * only the fields read here are declared. One document per ULB, design year and section (audited / unaudited).
 */
const XviFcAnnualAccountSchema = new Schema(
    {
        ulb: { type: Schema.Types.ObjectId, ref: "Ulb" },
        // Year of the accounts (the portal's Financial Year filter). Not the design year.
        yearId: { type: Schema.Types.ObjectId, ref: "Year" },
        design_year: { type: Schema.Types.ObjectId, ref: "Year" },
        sectionType: { type: String, enum: ["audited", "unaudited"] },
        form_status_id: { type: Number },
        documents: { type: Array, default: [] },
        updatedAt: { type: Date },
    },
    { collection: "xvifc_annualaccounts", autoIndex: false, autoCreate: false }
);

module.exports = mongoose.model("XviFcAnnualAccount", XviFcAnnualAccountSchema);
