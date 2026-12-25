const AnnualAccountData = require("../../models/AnnualAccounts");
const Year = require("../../models/Year");
const ObjectId = require("mongoose").Types.ObjectId;
const { years } = require("../../service/years");
const { XVIFC_FIRST_DESIGN_YEAR, getPublicUlbs, matchPublicUlbs } = require("../../service/xviFcPublished");

// XVI FC form statuses shown publicly: 5 = Under Review By MoHUA, 7 = Submission Acknowledged By MoHUA.
const XVIFC_PUBLIC_STATUS_IDS = [5, 7];

// XVI FC documents in display order. The first six use the same names as the 15th FC files.
const XVIFC_DOCUMENTS = [
    { docId: "balance-sheet", name: "Balance Sheet" },
    { docId: "balance-sheet-schedules", name: "Schedules To Balance Sheet" },
    { docId: "income-expenditure", name: "Income And Expenditure" },
    { docId: "income-statement-schedules", name: "Schedules To Income And Expenditure" },
    { docId: "cash-flow", name: "Cash Flow Statement" },
    { docId: "auditors-report", name: "Auditor Report" },
    { docId: "receipts-and-payments-statement", name: "Receipts And Payments Statement" },
    { docId: "notes-to-accounts", name: "Notes To Accounts" },
];

module.exports.XVIFC_DOCUMENTS = XVIFC_DOCUMENTS;

/* Match for XVI FC accounts that can be shown publicly: right year, right status, balance sheet uploaded, OM generated. */
const getXviFcPublicMatch = async (year, ulbId) => ({
    yearId: ObjectId(years[year]),
    form_status_id: { $in: XVIFC_PUBLIC_STATUS_IDS },
    documents: { $elemMatch: { docId: "balance-sheet", "currentUpload.file.path": { $nin: [null, ""] } } },
    ...matchPublicUlbs(await getPublicUlbs(ulbId), "design_year"),
});

module.exports.getXviFcPublicMatch = getXviFcPublicMatch;

/* Get the list of basic details of ULBs present in "UlbLedger" i.e "Standardised Excel".*/
module.exports.getStandardizedUlbsList = async (ulbName = null, ulbId = null, stateId = null, year = "2021-22", skip = 0, limit = 10) => {
    try {
        const matchCondition1 = {
            isStandardizable: { $ne: 'No' },
            year: year,
        };
        const matchCondition2 = {};

        if (ulbId) matchCondition1['ulb_id'] = ObjectId(ulbId);
        else if (ulbName) matchCondition2['ulb.name'] = ulbName;

        if (stateId) matchCondition2['ulbData.state'] = ObjectId(stateId);

        return [
            { $match: matchCondition1 },
            {
                $project: {
                    lastModifiedAt: 1,
                    ulb_id: 1,
                    year: 1,
                }
            },
            {
                $lookup: {
                    from: "ulbs",
                    let: { ulbId: "$ulb_id" },
                    pipeline: [
                        { $match: { $expr: { $eq: ["$_id", "$$ulbId"] } } },
                        { $project: { name: 1, state: 1 } }
                    ],
                    as: "ulbData"
                }
            },
            {
                $unwind: {
                    path: '$ulbData',
                    preserveNullAndEmptyArrays: false
                }
            },
            { $match: matchCondition2 },
            {
                $lookup: {
                    from: "states",
                    let: { stateId: '$ulbData.state' },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$_id', '$$stateId'] } } },
                        { $project: { name: 1, _id: 0 } }
                    ],
                    as: "stateData"
                }
            },
            { $addFields: { stateName: { $arrayElemAt: ["$stateData.name", 0] } } },
            { $unset: 'stateData' },
            {
                "$project": {
                    "type": "excel",
                    "modifiedAt": "$lastModifiedAt",
                    "stateName": 1,
                    "ulb": "$ulbData.name",
                    "ulbId": "$ulbData._id",
                    "section": "standardised",
                    "category": "balance",
                    "year": 1,
                    "fileName": {
                        "$concat": ["$stateName", "_", "$ulbData.name", "_", "balance", "_", year]
                    }
                }
            },
            // {
            //     $sort: {
            //         modifiedAt: -1,
            //         stateName: -1,
            //     }
            // },
            { $skip: Number(skip) },
            { $limit: Number(limit) },
        ]
    } catch (error) {
        console.error("Failed to create query: ", error);
    }
};

/* Get the list of basic details of ULBs whose "Raw files" are available. (2019 onwards)
   Pass limit = null to get the query without paging. */
module.exports.getRawUlbsList19Onwards = async (year = "2021-22", stateId = null, ulbName = null, ulbId = null, type = "pdf", category, skip = 0, limit = 10) => {
    try {
        const matchCondition = {};
        const year_id = years[year];
        const auditedArr = [{ $eq: ["$aaData.audited.year", { $toObjectId: year_id }] }];
        const unAuditedArr = [{ $eq: ["$aaData.unAudited.year", { $toObjectId: year_id }] }];
        const ALLOWED_STATUS = [
            {
                "aaData.status": "APPROVED",
                "aaData.actionTakenByRole": "STATE"
            },
            {
                "aaData.status": "APPROVED",
                "aaData.actionTakenByRole": "MoHUA"
            },
            {
                "aaData.status": "PENDING",
                "aaData.actionTakenByRole": "MoHUA"
            },
            { "aaData.currentFormStatus": { $in: [4, 6] } }
        ];

        // Add a check - check if balance sheet url is available.
        if (type === "pdf" || type === "excel") {
            addUrlCheck(auditedArr, unAuditedArr, 'audited', type);
            addUrlCheck(unAuditedArr, unAuditedArr, 'unAudited', type);
        }

        if (ulbId) matchCondition['_id'] = ObjectId(ulbId);
        else if (ulbName) matchCondition['name'] = ulbName;

        if (stateId) matchCondition['state'] = ObjectId(stateId);

        matchCondition['isPublish'] = true;

        // Function to push conditions into the arrays
        function addUrlCheck(auditedArr, unAuditedArr, fileType, type) {
            const filePath = `$aaData.${fileType}.provisional_data.bal_sheet.${type}.url`;

            auditedArr.push({
                $and: [
                    { $ne: [filePath.replace(`${fileType}`, "audited"), null] },
                    { $ne: [filePath.replace(`${fileType}`, "audited"), ""] }
                ]
            });

            unAuditedArr.push({
                $and: [
                    { $ne: [filePath.replace(`${fileType}`, "unAudited"), null] },
                    { $ne: [filePath.replace(`${fileType}`, "unAudited"), ""] }
                ]
            });
        }

        return [
            { $match: matchCondition },
            {
                $lookup: {
                    from: "states",
                    localField: "state",
                    foreignField: "_id",
                    as: "stateData"
                }
            },
            { $unwind: "$stateData" },
            // {
            //     $sort: {
            //         "stateData.name": 1,
            //         "name": 1
            //     }
            // },
            {
                $lookup: {
                    from: "annualaccountdatas",
                    localField: "_id",
                    foreignField: "ulb",
                    as: "aaData"
                }
            },
            { $unwind: "$aaData" },
            {
                $match: {
                    $or: [
                        { "aaData.audited.year": ObjectId(year_id) },
                        { "aaData.unAudited.year": ObjectId(year_id) }
                    ]
                }
            },
            { $match: { $or: ALLOWED_STATUS } },
            {
                $addFields: {
                    audited: {
                        $cond: [
                            { $and: auditedArr }, // condition
                            { $concat: ["$stateData.name", "_", "$name", "_", year, "_", "audited"] }, // if condition pass.
                            null // if condition fails.
                        ]
                    },
                    unAudited: {
                        $cond: [
                            { $and: unAuditedArr },
                            { $concat: ["$stateData.name", "_", "$name", "_", year, "_", "unAudited"] },
                            null
                        ]
                    }
                }
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    code: 1,
                    unAudited: 1,
                    audited: 1,
                    "stateData.name": 1,
                    "stateData.isUT": 1,
                    "stateData.isActive": 1,
                    "aaData.modifiedAt": 1
                }
            },
            {
                $match: {
                    $or: [
                        { audited: { $ne: null } },
                        { unAudited: { $ne: null } }
                    ]
                }
            },
            {
                $project: {
                    auditType: {
                        $cond: [
                            { $eq: ["$audited", null] },
                            "unAudited",
                            "audited"
                        ]
                    },
                    fileName: {
                        $cond: [
                            { $eq: ["$audited", null] },
                            "$unAudited",
                            "$audited"
                        ]
                    },
                    fileUrl: null,
                    modifiedAt: "$aaData.modifiedAt",
                    state: "$stateData.name",
                    type: type,
                    ulbId: "$_id",
                    ulbName: "$name",
                    year: year
                }
            },
            // {
            //   $sort: {
            // "stateData.name": 1,
            // name: 1,
            // "aaData.modifiedAt": -1
            //   }
            // },
            { $skip: Number(skip) },
            { $limit: Number(limit) }
        ]
    } catch (error) {
        console.error("Failed to create query: ", error);
    }
};

/* Get the list of ULBs whose XVI FC raw PDFs are available. Run on XviFcAnnualAccount.
   Returns one document: the requested page (same row shape as getRawUlbsList19Onwards) and the total count. */
module.exports.getXviFcPdfList = async (year, stateId, ulbName, ulbId, skip, limit) => {
    const ulbMatch = { "ulbData.isPublish": true };

    if (ulbId) ulbMatch["ulbData._id"] = ObjectId(ulbId);
    else if (ulbName) ulbMatch["ulbData.name"] = ulbName;

    if (stateId) ulbMatch["ulbData.state"] = ObjectId(stateId);

    return [
        { $match: await getXviFcPublicMatch(year, ulbId) },
        { $project: { ulb: 1, sectionType: 1, updatedAt: 1 } },
        { $lookup: { from: "ulbs", localField: "ulb", foreignField: "_id", as: "ulbData" } },
        { $unwind: "$ulbData" },
        { $match: ulbMatch },
        { $lookup: { from: "states", localField: "ulbData.state", foreignField: "_id", as: "stateData" } },
        { $unwind: "$stateData" },
        // The portal spells it "unAudited"; XVI FC stores "unaudited".
        { $addFields: { auditType: { $cond: [{ $eq: ["$sectionType", "unaudited"] }, "unAudited", "audited"] } } },
        {
            $project: {
                _id: "$ulbData._id",
                auditType: 1,
                fileName: { $concat: ["$stateData.name", "_", "$ulbData.name", "_", year, "_", "$auditType"] },
                fileUrl: null,
                modifiedAt: "$updatedAt",
                state: "$stateData.name",
                type: "pdf",
                ulbId: "$ulbData._id",
                ulbName: "$ulbData.name",
                year: year
            }
        },
        { $sort: { fileName: 1, _id: 1 } },
        { $facet: { rows: [{ $skip: skip }, { $limit: limit }], total: [{ $count: "count" }] } }
    ];
};

/* Get the list of basic details of ULBs whose "Raw files" are available. (2015 to 2018) */
module.exports.getRawUlbsList15To18 = async (year = "2015-16", stateId = null, ulbName = null, ulbId = null, type = "pdf", category, skip = 0, limit = 10) => {

    try {
        const matchCondition = {};

        if (ulbId) matchCondition['_id'] = ObjectId(ulbId);
        else if (ulbName) matchCondition['name'] = ulbName;

        if (stateId) matchCondition['state'] = ObjectId(stateId);

        matchCondition['isPublish'] = true;


        return [
            { $match: matchCondition },
            {
                $lookup: {
                    from: "states",
                    localField: "state",
                    foreignField: "_id",
                    as: "stateData"
                }
            },
            { $unwind: "$stateData" },
            // {
            //   $sort: {
            //     "stateData.name": 1,
            //     name: 1
            //   }
            // }
            {
                $lookup: {
                    from: "datacollectionforms",
                    localField: "_id",
                    foreignField: "ulb",
                    as: "aaData"
                }
            },
            { $unwind: { path: "$aaData" } },
            {
                $addFields: {
                    [type]: {
                        $cond: {
                            if: { $ne: [`$aaData.documents.financial_year_${year.replace('-', '_')}.${type}.url}`, ""] },
                            then: {
                                name: { $arrayElemAt: [`$aaData.documents.financial_year_${year.replace('-', '_')}.${type}.name`, 0] },
                                url: { $arrayElemAt: [`$aaData.documents.financial_year_${year.replace('-', '_')}.${type}.url`, 0] }
                            },
                            else: null
                        }
                    }
                }
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    code: 1,
                    state: 1,
                    data: 1,
                    "stateData.name": 1,
                    // "stateData.isUT": 1,
                    // "stateData.code": 1,
                    "stateData.isActive": 1,
                    pdf: 1,
                    excel: 1,
                    "aaData.modifiedAt": 1,
                }
            },
            { $match: { [`${type}.url`]: { $ne: null } } },
            {
                $project: {
                    fileName: {
                        $cond: [
                            { $ne: [`$${type}.url`, null] },
                            { $concat: ["$stateData.name", "_", "$name", "_", year] },
                            null
                        ]
                    },
                    fileUrl: `$${type}.url`,
                    modifiedAt: "$aaData.modifiedAt",
                    state: "$stateData.name",
                    type: type,
                    ulbId: "$_id",
                    ulbName: "$name",
                    year: year
                }
            },
            { $skip: Number(skip) },
            { $limit: Number(limit) }
        ]

    } catch (error) {
        console.error("Failed to create query: ", error);
    }
}

/* Get the list of ULBs whose "Budget Pdf" are available. From 2026-27, only once the ULB's OM is generated. */
module.exports.getBudgetPdfs = async (year = "2021-22", stateId = null, ulbName = null, ulbId = null, type = "pdf", category, skip = 0, limit = 10) => {
    try {
        const matchCondition = { "isPublish": true };

        if (ulbId) matchCondition['_id'] = ObjectId(ulbId);
        else if (ulbName) matchCondition['name'] = ulbName;

        if (stateId) matchCondition['state'] = ObjectId(stateId);

        if (year >= XVIFC_FIRST_DESIGN_YEAR) {
            const publicUlbs = await getPublicUlbs(ulbId);
            matchCondition['_id'] = { $in: publicUlbs.find((item) => item.year === year)?.ulbs || [] };
        }

        const query = [
            { $match: matchCondition },
            {
                $lookup: {
                    from: "states",
                    localField: "state",
                    foreignField: "_id",
                    as: "state"
                }
            },
            {
                $unwind: {
                    path: "$state",
                    preserveNullAndEmptyArrays: true
                }
            },
            {
                $lookup: {
                    from: "budgetdocuments",
                    localField: "_id",
                    foreignField: "ulb",
                    as: "budgetDocs"
                }
            },
            { $match: { budgetDocs: { $ne: [] } } },
            {
                $project: {
                    ulbId: "$_id",
                    ulbName: "$name",
                    state: "$state.name",
                    budgetDocs: 1
                }
            },
            { $unwind: "$budgetDocs" },
            { $unwind: "$budgetDocs.yearsData" },
            { $match: { "budgetDocs.yearsData.designYear": year } },
            {
                $addFields: {
                    cfrFiles: {
                        $filter: {
                            input: "$budgetDocs.yearsData.files",
                            as: "file",
                            cond: { $eq: ["$$file.source", "cfr"] }
                        }
                    },
                    ulbFiles: {
                        $filter: {
                            input: "$budgetDocs.yearsData.files",
                            as: "file",
                            cond: {
                                $and: [
                                    { $eq: ["$$file.type", "pdf"] },
                                    { $eq: ["$$file.source", "ulb"] }
                                ]
                            }
                        }
                    },
                    dnfFiles: {
                        $filter: {
                            input: "$budgetDocs.yearsData.files",
                            as: "file",
                            cond: { $eq: ["$$file.source", "dni"] }
                        }
                    }
                }
            },
            {
                $addFields: {
                    selectedFiles: {
                        $cond: [
                            { $gt: [{ $size: "$cfrFiles" }, 0] },
                            "$cfrFiles",
                            {
                                $cond: [
                                    { $gt: [{ $size: "$ulbFiles" }, 0] },
                                    "$ulbFiles",
                                    "$dnfFiles"
                                ]
                            }
                        ]
                    }
                }
            },
            {
                $project: {
                    _id: "$ulbId",
                    ulbId: "$ulbId",
                    ulbName: 1,
                    state: 1,
                    year: "$budgetDocs.yearsData.designYear",
                    fileName: { $concat: ["$state", "_", "$ulbName", "_", "$budgetDocs.yearsData.designYear"] },
                    fileUrl: { $arrayElemAt: ["$selectedFiles.url", 0] },
                    modifiedAt: { $arrayElemAt: ["$selectedFiles.createdAt", 0] },
                    type,
                    section: "budgetPdf"
                }
            },
            { $skip: Number(skip) },
            { $limit: Number(limit) }
        ]

        // console.log(JSON.stringify(query, null, 2));
        return query;

    } catch (error) {
        console.error("Failed to create query: ", error);
    }
};

/**
 * @description
 * let CONDITION = "Do you wish to submit Audited/Provisional Accounts for 20xy-xz?"
 * Based on the value of "showOptionBox", {{CONDITION}} will be shown or hidden on the frontend for the current year.
 * 
 * Logic:
 * 1. If accessYear == module year (i.e., for new ULBs), set "showOptionBox" to true.
 * 2. For old ULBs:
 *    a. - If the response/ answer to {{CONDITION}} is "No", set "showOptionBox" to true
 *       - For all design year (21-22 onwards, audited/ provisional) {{CONDITION}} must be "NO".
 *    b. - If {{CONDITION}} is "Yes" for any one design year, set "showOptionBox" to false
 *       - For any one design year (21-22 onwards, audited/ provisional) if {{CONDITION}} is "Yes".
 *       - If the "showOptionBox" is false then the {{CONDITION}} must be true, so that the next questions are shown.
 * 3. This logic applies from design year 24-25 onwards.
 */
module.exports.showOptionBox = async (ulbData, currYearObj, prevYearObj) => {
    let showOptionBox = true;

    // New ULB --> showOptionBox = true
    const currYearKey = getYearKey(currYearObj.year);
    const prevYearKey = getYearKey(prevYearObj.year);
    if (ulbData[currYearKey] && !ulbData[prevYearKey]) return true;

    // Any one {{CONDITION}} is "Yes" for perv years --> showOptionBox = false;
    return await checkPrevYrFilledStatus(ulbData._id);
}

// eg: Input: 2024-25, Output: access_2425
function getYearKey(year) {
    let yearArr = year.split("-")
    return "access_" + `${(yearArr[0]).toString().slice(-2)}${(yearArr[1]).toString().slice(-2)}`
}

// eg: Input: 21, Output: obj of 2021-22, 2022-23, 2023-24... 
// sameple output [ { _id: 606aaf854dff55e6c075d219, year: '2021-22', isActive: true }...]
async function getDesiredYears(yr) {
    return await Year.aggregate(
        [{
            $match: {
                $expr: {
                    $gt: [{ $toInt: { $arrayElemAt: [{ $split: ["$year", "-"] }, 1] } }, yr]
                }
            }
        }]
    );
}

async function checkPrevYrFilledStatus(ulbId) {
    const yearObj = await getDesiredYears(21);
    const yearToBeChecked = yearObj.map((ele) => ObjectId(ele._id));

    const aaFilledStatusReport = await AnnualAccountData.aggregate([
        {
            $match: {
                ulb: ObjectId(ulbId),
                design_year: { $in: yearToBeChecked },
                $or: [
                    //Under Review By State, Under Review By MoHUA, Submission Acknowledged By MoHUA
                    { currentFormStatus: { $in: [3, 4, 6] } },
                    {
                        status: { $in: ["PENDING", "APPROVED"] },
                        isDraft: false
                    }
                ]
            }
        },
        {
            $group: {
                _id: "$ulb",
                auditedTrueCount: { $sum: { $cond: [{ $eq: ["$audited.submit_annual_accounts", true] }, 1, 0] } },
                auditedFalseCount: { $sum: { $cond: [{ $eq: ["$audited.submit_annual_accounts", false] }, 1, 0] } },
                unAditedTrueCount: { $sum: { $cond: [{ $eq: ["$unAudited.submit_annual_accounts", true] }, 1, 0] } },
                unAuditedFalseCount: { $sum: { $cond: [{ $eq: ["$unAudited.submit_annual_accounts", false] }, 1, 0] } },
            }
        },
        {
            $project: {
                audited: {
                    true: "$auditedTrueCount",
                    false: "$auditedFalseCount"
                },
                unAudited: {
                    true: "$unAditedTrueCount",
                    false: "$unAuditedFalseCount"
                }
            }
        }
    ]);

    // If ULB is not found --> showOptionBox.
    if (!aaFilledStatusReport.length) return true;

    // If any one filled status is true return true; else false;
    if (aaFilledStatusReport[0].audited.true > 0 || aaFilledStatusReport[0].unAudited.true > 0) return false;
    else return true;

}