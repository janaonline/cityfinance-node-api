const ObjectId = require('mongoose').Types.ObjectId;
const Year = require('../../models/Year');
const AnnualAccountData = require('../../models/AnnualAccounts');
const LedgerLog = require('../../models/LedgerLog');
const BudgetDocument = require('../../models/budgetDocument');
const Indicator = require('../../models/indicators');
const BondIssuerItem = require('../../models/BondIssuerItem');
const TwentyEightSlbForm = require('../../models/TwentyEightSlbsForm');
const XviFcSlbForm = require('../../models/XviFcSlbForm');
const { YEAR_CONSTANTS_IDS } = require('../../util/FormNames');
const { XVIFC_FIRST_DESIGN_YEAR, getPublicUlbs, matchPublicUlbs } = require('../../service/xviFcPublished');
module.exports.ALLOWED_SLB_STATUS = [
	{ status: "APPROVED" },
	{
		status: "PENDING",
		actionTakenByRole: "MoHUA"
	},
	{
		status: "PENDING",
		actionTakenByRole: "STATE"
	},
	{
		actionTakenByRole: "ULB",
		isDraft: false
	},
	{ currentFormStatus: { $in: [3, 4, 6] } }
];

// XVI FC SLBs shown publicly: under review (5) or acknowledged (7) by MoHUA. Exemption stubs hold no data.
// The ULB's OM must be generated too: use it with matchPublicUlbs().
module.exports.PUBLISHED_XVIFC_SLB = {
	currentFormStatus: { $in: [5, 7] },
	isActive: true,
	isDeleted: { $ne: true },
	isExemptionStub: { $ne: true },
};

// Returns latest audited/ unAudited year with data.
module.exports.getLatestAfsYear = async (req, res) => {
	try {
		const auditType = req.query.auditType;
		const key = `${auditType}.year`;
		const afsDistinctYearKeys = await AnnualAccountData.distinct(key);
		const yearsObj = await getYearsList();

		// reduce() is performing lexicographical comparison (works correctly only if values have the same format and length)
		const afsYears = afsDistinctYearKeys.map((id) => yearsObj[id]);
		// .reduce((max, year) => (year > max ? year : max));

		res.status(200).json({
			success: true,
			afsYears,
		});
	} catch (error) {
		console.error('Error in getLatestAfsYear(): ', error);
		res.status(500).json({
			success: false,
			message: `Error in getLatestAfsYear(): ${error.message}`,
		});
	}
};

// Returns latest standardized/ ledger year with data.
module.exports.getLatestStandardizedYear = async (req, res) => {
	try {
		const years = await getStandardizedYears(req.query);
		years.sort((a, b) => b.localeCompare(a));

		res.status(200).json({
			success: true,
			ledgerYears: years,
		});
	} catch (error) {
		console.error('Error in getLatestStandardizedYear(): ', error);
		res.status(500).json({
			success: false,
			message: `Error in getLatestStandardizedYear(): ${error.message}`,
		});
	}
};

// Helper: Get distinct standardized years
const getStandardizedYears = ({ stateCode, ulbId, auditStatus }) => {
	const condition = { isStandardizable: { $ne: 'No' } };

	if (stateCode) condition.state_code = stateCode;
	if (ulbId && ObjectId.isValid(ulbId))
		condition.ulb_id = new ObjectId(ulbId);
	if (auditStatus) condition.audit_status = auditStatus;

	return LedgerLog.distinct('year', condition);
};

module.exports.getStandardizedYears = getStandardizedYears;

// Returns latest budget year with data.
module.exports.getLatestBudgetYear = async (req, res) => {
	try {
		const years = await getBudgetYears(req.query);
		years.sort((a, b) => b.localeCompare(a));

		res.status(200).json({
			success: true,
			budgetYears: years,
		});
	} catch (error) {
		console.error('Error in getLatestBudgetYear(): ', error);
		res.status(500).json({
			success: false,
			message: `Error in getLatestBudgetYear(): ${error.message}`,
		});
	}
};

// Helper: Get distinct budget years. From 2026-27, only the budgets of ULBs whose OM is generated count.
const getBudgetYears = async ({ ulbId: ulb }) => {
	const condition = {};
	if (ulb && ObjectId.isValid(ulb)) condition.ulb = new ObjectId(ulb);

	const publicUlbs = await getPublicUlbs(condition.ulb);
	const budgetYears = await BudgetDocument.aggregate([
		{ $match: condition },
		{ $unwind: '$yearsData' },
		{
			$match: {
				$or: [
					{ 'yearsData.designYear': { $lt: XVIFC_FIRST_DESIGN_YEAR } },
					...publicUlbs.map(({ year, ulbs }) => ({ 'yearsData.designYear': year, ulb: { $in: ulbs } })),
				],
			},
		},
		{ $group: { _id: '$yearsData.designYear' } },
	]);

	return budgetYears.map(({ _id }) => _id);
};

/**
 * SLBs data is available in "indicators", "twentyeightslbforms" and "xvifc_slb_forms" collection.
 * "indicators": data uploaded to DB - CEPT data.
 * "twentyeightslbforms": data uploaded by ULBs (design year 2021-22 onwards).
 * "xvifc_slb_forms": data uploaded by ULBs (design year 2026-27 onwards).
 * if "fetchCeptYears" from req.query is true then skip the years from "twentyeightslbforms" collection.
 * else return combination of all three.
 */
module.exports.getLatestSlbYear = async (req, res) => {
	try {
		const years = await getSlbYears(req.query);
		years.sort((a, b) => b.localeCompare(a));

		res.status(200).json({
			success: true,
			slbYears: years,
		});
	} catch (error) {
		console.error('Error in getLatestSlbYear(): ', error);
		res.status(500).json({
			success: false,
			message: `Error in getLatestSlbYear(): ${error.message}`,
		});
	}
};

// Helper: Get distinct slb years
const getSlbYears = async ({ ulb, fetchCeptYears }) => {
	const condition = {};
	if (ulb && ObjectId.isValid(ulb)) condition.ulb = new ObjectId(ulb);

	// Skip years from "twentyeightslbforms" collection.
	if (fetchCeptYears === 'true') {
		const [ceptYears, xviFcYears] = await Promise.all([
			Indicator.distinct('year', condition),
			getXviFcSlbYears(condition)
		]);
		return [...new Set([...ceptYears, ...xviFcYears])];
	}

	const condition2 = {
		...condition,
		$or: this.ALLOWED_SLB_STATUS
	}

	let [before_2021_22, after_2021_22, xviFcYears] = await Promise.all([
		Indicator.distinct('year', condition),
		TwentyEightSlbForm.distinct('data.actual.year', condition2),
		getXviFcSlbYears(condition)
	]);

	after_2021_22 = !Array.isArray(after_2021_22) ?
		[] :
		after_2021_22.map((yearId) => YEAR_CONSTANTS_IDS[yearId]);

	return [...new Set([...before_2021_22, ...after_2021_22, ...xviFcYears])];
};

// Helper: Get actual years of the published XVI FC slbs. eg: design year 2026-27 has the actuals of 2025-26.
const getXviFcSlbYears = async (condition) => {
	const publicMatch = matchPublicUlbs(await getPublicUlbs(condition.ulb), 'year');
	const [designYearIds, yearsObj] = await Promise.all([
		XviFcSlbForm.distinct('year', { ...condition, ...module.exports.PUBLISHED_XVIFC_SLB, ...publicMatch }),
		getYearsList()
	]);

	return designYearIds
		.map((id) => yearsObj[id])
		.filter(Boolean)
		.map((designYear) => designYear.split('-').map((y) => Number(y) - 1).join('-'));
};

// Returns latest bond issuer year with data.
module.exports.getLatestBorrwoingsYear = async (req, res) => {
	try {
		const years = await getBorrowingYears(req.query);
		years.sort((a, b) => b.localeCompare(a));

		res.status(200).json({
			success: true,
			borrowingYears: years,
		});
	} catch (error) {
		console.error('Error in getLatestBorrwoingsYear(): ', error);
		res.status(500).json({
			success: false,
			message: `Error in getLatestBorrwoingsYear(): ${error.message}`,
		});
	}
};

// Helper: Get distinct slb years
const getBorrowingYears = ({ ulbId, stateId: state }) => {
	const condition = {};
	if (ulbId && ObjectId.isValid(ulbId)) condition.ulbId = new ObjectId(ulbId);
	if (state && ObjectId.isValid(state)) condition.state = new ObjectId(state);

	return BondIssuerItem.distinct('yearOfBondIssued', condition);
};

// eg: {606aadac4dff55e6c075c507: '2020-21', 606aaf854dff55e6c075d219: '2021-22', ...}
// Rejects on failure, so the callers can return a server error.
const getYearsList = async () => {
	const yearsObj = await Year.aggregate([
		{
			$group: {
				_id: null,
				keyValuePairs: {
					$push: {
						k: { $toString: '$_id' },
						v: '$year',
					},
				},
			},
		},
		{
			$project: {
				_id: 0,
				result: { $arrayToObject: '$keyValuePairs' },
			},
		},
	]);

	return yearsObj[0]?.result || {};
};

module.exports.getYearsList = getYearsList;

// Returns last modified date from ledgerLogs.
module.exports.getLastModifiedDate = async (req, res) => {
	try {
		const { state_code, ulb_id, year } = req.query;
		const findCondition = {};
		if (state_code) findCondition['state_code'] = state_code;
		if (ulb_id) findCondition['ulb_id'] = ObjectId(ulb_id);
		if (year) findCondition['year'] = year;

		const result = await getLastModifiedDateHelper(findCondition);

		res.status(200).json({
			lastModifiedAt: result?.[0]?.lastModifiedAt || null,
		});
	} catch (error) {
		console.error('Error fetching last modified date:', error);
		res.status(500).json({ error: 'Internal server error' });
	}
};

// Helper: function to find last modified date based on find condition.
module.exports.getLastModifiedDateHelper = (findCondition) => {
	return LedgerLog.find(findCondition, {
		lastModifiedAt: 1,
		_id: 0,
	})
		.sort({ lastModifiedAt: -1 })
		.limit(1)
		.lean();
};

// eg: Input: 750000, Output: '500K-1M'
module.exports.getPopulationCategory = (population) => {
	if (population < 100000) return '<100K';
	else if (population >= 100000 && population < 500000) return '100K-500K';
	else if (population >= 500000 && population < 1000000) return '500K-1M';
	else if (population >= 1000000 && population < 4000000) return '1M-4M';
	else if (population >= 4000000) return '4M+';
	else return 'NA';
};

// `Intl.NumberFormat` API to format the number with commas (use: Indian locale "en-IN").
module.exports.formatNumberWithCommas = (num) => {
	const formatter = new Intl.NumberFormat('en-IN');
	return formatter.format(num);
};
