const ObjectId = require("mongoose").Types.ObjectId;
const FormsJson = require('../../../models/FormsJson');
const TwentyEightSlbsForm = require('../../../models/TwentyEightSlbsForm');
const XviFcSlbForm = require('../../../models/XviFcSlbForm');
const { years } = require('../../../service/years');
const { getPublicUlbs, matchPublicUlbs } = require('../../../service/xviFcPublished');
const { ALLOWED_SLB_STATUS, PUBLISHED_XVIFC_SLB, getYearsList } = require('../../common/common');
const UNIT_TYPE = {
    'lpcd': 'litres per capita per day (lpcd)',
    '%': 'Percent',
    'Hours/day': 'Hours per day',
    'Nos./Year': 'Nos. per year',
};
// Actuals from this year onwards come from the XVI FC form.
const XVIFC_FIRST_YEAR = '2025-26';
const XVIFC_SLB_FORM_ID = 32;
// Indicator type (req.query) -> section of the XVI FC form.
const XVIFC_SECTIONS = {
    'water supply': 'Water Supply',
    'sanitation': 'Sewerage Management',
    'solid waste': 'Solid Waste Management',
    'storm water': 'Storm Water Drainage',
};
/**
 * Fetch data from TwentyEightSlbsForm collection (XviFcSlbForm from 2025-26 onwards).
 * If T is designYear then actuals is in design year: T + 1, targets is in design year: T.
 * User requests "actual" (year) in req.query.
 */
module.exports.slbIndicators = async (req, res) => {
    try {
        let { type, compUlb, ulb, year } = req.query;
        const isXviFc = year >= XVIFC_FIRST_YEAR;
        if (!isXviFc && !(year in years)) throw new Error("Invalid year.");
        if (!(type)) throw new Error("Invalid indicator type.");
        type = type.toLowerCase();

        // designYear = acutals_year + 1
        const designYearName = year.split('-').map(y => Number(y) + 1).join('-');
        const designYear = isXviFc ? await getYearId(designYearName) : years[designYearName];
        if (isXviFc && !designYear) throw new Error("Invalid year.");
        [designYear, ulb].forEach(objId => {
            if (!ObjectId.isValid(objId)) {
                throw new Error(`Invalid ObjectId: ${objId}`);
            }
        });

        const getSlbData = isXviFc ? getXviFcSlbData : getTwentyEightSlbData;
        const results = await getSlbData(ulb, compUlb, designYear, type);
        const nationalAvg = results[0] || [];
        const ulbData = results[1] || [];
        const compUlbData = results[2] || [];

        const data = createResStruct(nationalAvg, ulbData, compUlbData)?.sort((a, b) => a.name.localeCompare(b.name));

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        console.error("SLB Metrics Fetch Error:", error.message);
        // 400: client errors, 500: unexpected server errors
        const statusCode = error.message && (
            error.message.includes("Invalid year.") ||
            error.message.includes("Invalid indicator type.") ||
            error.message.includes("Invalid ObjectId")
        ) ? 400 : 500;

        return res.status(statusCode).json({
            success: false,
            data: [],
            msg: 'Failed to fetch SLB metrics. ',
        });
    }
}

// Years come from the DB, so a new year needs no code change.
const getYearId = async (yearName) => {
    const yearsObj = await getYearsList();
    return Object.keys(yearsObj).find(id => yearsObj[id] === yearName);
}

// Returns [nationalAvg, ulbData, compUlbData] - design year 2021-22 to 2025-26.
const getTwentyEightSlbData = (ulb, compUlb, designYear, type) => {
    const nationalAvgQuery = getNationalAvgQuery(designYear, type);
    const ulbDataQuery = getUlbDataQuery(ulb, designYear, type);

    const promises = [
        TwentyEightSlbsForm.aggregate(nationalAvgQuery),
        TwentyEightSlbsForm.aggregate(ulbDataQuery),
    ]

    if (compUlb && ObjectId.isValid(compUlb)) {
        const compUlbDataQuery = getUlbDataQuery(compUlb, designYear, type);
        promises.push(TwentyEightSlbsForm.aggregate(compUlbDataQuery));
    }

    return Promise.all(promises);
}

// Returns [nationalAvg, ulbData, compUlbData] - design year 2026-27 onwards.
const getXviFcSlbData = async (ulb, compUlb, designYear, type) => {
    const [indicators, publicUlbs] = await Promise.all([getXviFcIndicators(designYear, type), getPublicUlbs()]);
    if (!indicators.length) return [];

    const condition = { ...PUBLISHED_XVIFC_SLB, year: ObjectId(designYear), ...matchPublicUlbs(publicUlbs, 'year') };
    const ulbIds = [ulb, compUlb].filter(id => id && ObjectId.isValid(id));
    const averages = indicators.map(({ key }) => [key, { $avg: `$data.${key}.actual` }]);

    const [[national], forms] = await Promise.all([
        XviFcSlbForm.aggregate([
            { $match: condition },
            { $group: { _id: null, ...Object.fromEntries(averages) } },
        ]),
        XviFcSlbForm.find({ ...condition, ulb: { $in: ulbIds } }, { ulb: 1, data: 1 })
            .populate('ulb', 'name slug')
            .lean(),
    ]);

    const getUlbData = (ulbId) => {
        // equals() also matches upper-case ids.
        const form = forms.find(({ ulb }) => ulb?._id.equals(ulbId));
        if (!form) return [];

        return indicators.map(({ key, label, meta, placeholder }) => ({
            _id: label,
            unit: meta.unit,
            // Upper end of the range the ULB sees in the form. eg: '0-999' -> 999
            benchmark: parseInt(placeholder?.split('-')[1], 10) || null,
            actual: form.data?.[key]?.actual,
            ulbName: form.ulb.name,
            ulbSlug: form.ulb.slug,
        }));
    };

    return [
        national ? indicators.map(({ key, label }) => ({ _id: label, actual: national[key] })) : [],
        getUlbData(ulb),
        getUlbData(compUlb),
    ];
}

// Indicators of the given type from the year's form config, else from the latest one.
const getXviFcIndicators = async (designYear, type) => {
    const configs = await FormsJson.find({ formId: XVIFC_SLB_FORM_ID, isActive: true }, { design_year: 1, data: 1 })
        .sort({ createdAt: -1 })
        .lean();
    const config = configs.find(({ design_year }) => String(design_year) === String(designYear)) || configs[0];
    if (!config) throw new Error('XVI FC SLB form config not found.');

    const section = XVIFC_SECTIONS[type];
    return config.data.filter(field => field.formFieldType === 'actualTarget' && field.meta?.section === section);
}

const getNationalAvgQuery = (designYear, type) => {
    return [
        {
            $match: {
                design_year: { $in: [ObjectId(designYear)] },
                $or: ALLOWED_SLB_STATUS
            }
        },
        {
            $unwind: {
                path: '$data',
                preserveNullAndEmptyArrays: false
            }
        },
        { $match: { 'data.type': type } },
        {
            $group: {
                _id: '$data.question',
                actual: { $avg: '$data.actual.value' }
            }
        },
    ]
}

const getUlbDataQuery = (ulbId, designYear, type) => {
    return [
        {
            $match: {
                ulb: ObjectId(ulbId),
                design_year: ObjectId(designYear),
                $or: ALLOWED_SLB_STATUS,
            }
        },
        {
            $unwind: {
                path: "$data",
                preserveNullAndEmptyArrays: true
            }
        },
        {
            $project: {
                ulb: 1,
                data: 1,
                design_year: 1
            }
        },
        { $match: { 'data.type': type } },
        {
            $lookup: {
                from: 'ulbs',
                localField: 'ulb',
                foreignField: '_id',
                as: 'ulbData'
            }
        },
        {
            $addFields: {
                ulbName: { $arrayElemAt: ['$ulbData.name', 0] },
                ulbSlug: { $arrayElemAt: ['$ulbData.slug', 0] },
                benchmark: {
                    $let: {
                        vars: { yearSplit: { $split: [{ $ifNull: ['$data.range', ''] }, '-'] } },
                        in: {
                            $convert: {
                                input: { $arrayElemAt: ["$$yearSplit", 1] },
                                to: "int",
                                onError: null,
                                onNull: null,
                            }
                        }
                    }
                }
            }
        },
        {
            $project: {
                _id: '$data.question',
                ulb: 1,
                unit: '$data.unit',
                benchmark: 1,
                actual: '$data.actual.value',
                ulbName: 1,
                ulbSlug: 1,
            }
        }
    ]
}

// Create response structure.
// eg: [{
//     "value": 98.67,
//     "ulbName": "Ahmedabad Municipal Corporation",
//     "unitType": "Percent",
//     "benchMarkValue": 100,
//     "name": "Coverage of water supply connections",
//     "compPercentage": 100, // if compUlbData.length is > 0
//     "nationalValue": 68.39818181818183
// },...]
const createResStruct = (nationalAvg = [], ulbData = [], compUlbData = []) => {
    const result = {};
    for (const item of nationalAvg) {
        if (!item) continue;

        result[item._id] = {
            ...(result[item._id] || {}),
            nationalValue: item.actual ?? null,
            name: item._id
        };
    }

    for (const item of ulbData) {
        if (!item || typeof item._id !== "string") continue;

        if (!result[item._id]) {
            result[item._id] = {
                nationalValue: null,
                name: item._id
            };
        }

        result[item._id].value = item.actual ?? null;
        result[item._id].benchMarkValue = item.benchmark ?? null;
        result[item._id].unitType = UNIT_TYPE[item.unit] ?? UNIT_TYPE['%'];
        result[item._id].ulbName = item.ulbName || "ULB";
        result[item._id].ulbSlug = item.ulbSlug || "slug";
    }

    for (const item of compUlbData) {
        if (!item || typeof item._id !== "string") continue;
        if (!result[item._id]) {
            result[item._id] = {
                nationalValue: null,
                name: item._id
            };
        }

        result[item._id].compPercentage = item.actual ?? null;
    }

    return Object.values(result);
}
