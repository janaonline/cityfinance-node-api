const ObjectId = require("mongoose").Types.ObjectId;
const XviFcOmUlb = require("../models/XviFcOmUlb");

// First design year of the XVI FC. Budgets of earlier years are public without an OM.
module.exports.XVIFC_FIRST_DESIGN_YEAR = "2026-27";

/* ULBs whose XVI FC data is public, i.e. MoHUA has generated the OM that covers them. Pass ulbId to check one ULB.
   Returns one item per design year. eg: [{ _id: ObjectId, year: "2026-27", ulbs: [ObjectId, ...] }] */
module.exports.getPublicUlbs = (ulbId) => {
    const condition = { om: { $ne: null } };
    if (ulbId) condition.ulbId = ObjectId(ulbId);

    return XviFcOmUlb.aggregate([
        { $match: condition },
        { $group: { _id: "$year", ulbs: { $addToSet: "$ulbId" } } },
        { $lookup: { from: "years", localField: "_id", foreignField: "_id", as: "yearData" } },
        { $project: { ulbs: 1, year: { $arrayElemAt: ["$yearData.year", 0] } } },
    ]);
};

/* Match for the forms of those ULBs. yearField: the form's design year field. No public ULBs matches nothing. */
module.exports.matchPublicUlbs = (publicUlbs, yearField) => {
    if (!publicUlbs.length) return { _id: null };
    return { $or: publicUlbs.map(({ _id, ulbs }) => ({ [yearField]: _id, ulb: { $in: ulbs } })) };
};
